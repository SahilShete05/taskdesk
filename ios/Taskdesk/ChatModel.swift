import Combine
import SwiftUI

/// A reply sent from this phone that the chat from Taskdesk does not show yet: it shows at once, marked "Sending…".
struct ChatOutgoing: Identifiable, Equatable {
    let event: ChatEvent
    /// Replies from the person in the chat when this one was sent; one more means Taskdesk has it.
    let before: Int
    var accepted = false
    var id: String { event.id }
}

/// What the open chat shows from the Store. The chat screen does not observe the Store (every list poll, every 4 s
/// while an agent works, built the whole chat again); it rebuilds only when this changes.
struct ChatStoreView: Equatable {
    var task: TaskItem?
    var me: Me?
    var offline = false
    var people: [String: PersonItem] = [:]
    var places: [PlaceItem] = []
    var browser = false
    var bot: BotStats?
    var flash: Store.Flash?
    var sharedInto: Store.SharedInto?
    var paired = false
    var tabs: [TaskItem] = []
    var fullContext = false
    var starting = false
}

/// Everything the chat shows that is worked out from its events, in one pass whenever the events, the sent replies,
/// the voice messages on their way, the answered cards or the people change. The view's body reads only these: before,
/// each build walked the whole chat about a hundred times (rows, answers, the dock, the quotable messages, the steps).
struct ChatDerived: Equatable {
    /// The chat without the cards in the dock; tool calls in a row fold into one line.
    var rows: [ChatRow] = []
    /// Edited file paths for each finished turn that edited files, keyed by the id of that turn's last shown row.
    var turnFiles: [String: [String]] = [:]
    /// What the dock shows, in this order: questions, else a proposal, else the done card.
    var dockIds: Set<String> = []
    var noOpenAsks = true
    /// The one open question card (the newest; the server keeps one open).
    var focusedAsk: ChatEvent?
    /// An open merge, split, move or Mac card: the "Taskdesk suggests" bar.
    var dockProposal: ChatEvent?
    /// The open done card.
    var dockDone: ChatEvent?
    /// The decision stack whose cards wait (Stack.swift): in the dock while no question card is open.
    var dockStack: ChatEvent?
    var askAnswers: [String: PastAnswer] = [:]
    var doneAnswers: [String: PastAnswer] = [:]
    /// Messages that only picked an option of a card: the folded card shows them, not a bubble.
    var picks: Set<String> = []
    /// Multiplayer: who answered each question card, when it was someone else.
    var answeredBy: [String: String] = [:]
    /// Multiplayer: the name above a message someone else typed.
    var authors: [String: String] = [:]
    /// The messages a reply can quote (their long-press menu has Reply).
    var quotable: Set<String> = []
    var replyCount = 0
    /// The task's prompt as the first message while the server's chat has none of the person yet.
    var firstMessage: ChatEvent?
    /// This task's voice messages that the chat from Taskdesk does not show yet, by their chat event's id.
    var myVoice: [VoiceOutbox.Item] = []
    var voiceItems: [String: VoiceOutbox.Item] = [:]
    /// The last message, answer or card is the agent's text (the small Archive under it).
    var lastIsAssistant = false
    /// Between turns: the newest item is the person's message (a turn starting, web Chat.tsx `turnStarting`).
    var turnStarting = true
    /// The person's messages after the open card (CardFold).
    var sentAfterCard = 0
    /// Agent messages that cite each person message ("1 reply" / "{n} replies", web/cite.ts).
    var replies: [String: [String]] = [:]
    /// Parsed `[On: …]` and `[Replying to …]` cites above assistant messages (web/cite.ts).
    var cites: [String: Cites.Resolved] = [:]

    /// The open card (the one the dock draws).
    var openCardId: String? { focusedAsk?.id ?? dockStack?.id ?? dockProposal?.id ?? dockDone?.id }
}

/// One open chat: its events, the poll, and what is worked out from them (`d`). Owned by the chat screen through
/// @StateObject, so it is made once per open task (not on every build of the screen) and the poll is one loop.
@MainActor
final class ChatModel: ObservableObject {
    let taskId: String
    let store: Store
    @Published private(set) var events: [ChatEvent]
    /// The chat from Taskdesk is in (until then the saved copy or the loading look shows).
    @Published private(set) var loaded = false
    @Published var error: String?
    /// The chat could not load yet (no events from the server or the cache): an error with Try again (#1322).
    @Published private(set) var loadError: String?
    @Published var outbox: [ChatOutgoing] = [] { didSet { if outbox != oldValue { derive() } } }
    /// Cards the person replied to on this phone: they leave the dock at once, before Taskdesk confirms.
    @Published var repliedCards: Set<String> = [] { didSet { if repliedCards != oldValue { derive() } } }
    /// Decision stacks closed on this phone while `stack-close` is in flight: they leave the dock at once and roll back on refusal.
    @Published var closedStacks: [String: String] = [:] { didSet { if closedStacks != oldValue { derive() } } }
    /// Optimistic emoji reactions in flight per event id, applied on top of server reactions until the next load settles.
    @Published var pendingReacts: [String: [Reactions.Pending]] = [:]
    /// Bumped by the person's own send: the chat scrolls to it wherever it was.
    @Published private(set) var sent = 0
    /// Reply to one earlier message (Quote.swift): kept per task next to the draft.
    @Published var quote: QuoteDrafts.Saved? { didSet { if quote != oldValue { QuoteDrafts.set(taskId, quote) } } }
    @Published private(set) var d = ChatDerived()
    @Published private(set) var seen = ChatStoreView()
    /// The reply box's text (observed by the reply box only) and its attachments (the composer only).
    let draftBox: DraftBox
    let files: AttachmentDraft
    /// The recording and dictation of the reply box, observed only by the composer's parts. Owned by VoiceRecorder,
    /// not by this model: a screen made again (a preview beside the chat, back to the list) never ends a recording.
    var dictation: Dictation { VoiceRecorder.shared.box(taskId).dictation }
    var voice: VoiceNote { VoiceRecorder.shared.box(taskId).voice }
    /// The agent's text while it writes (the push stream's `delta`, AgentText.swift): observed by the StreamingBubble
    /// only. It goes in the same update in which a load brings its message (`live.settle`).
    let live: AgentText

    /// The ETag of the chat the model has (the poll mostly gets a 304 with it).
    private var etag: String?
    /// Every load counts up: an answer to an older load that comes after a newer one's is dropped.
    private var generation = 0
    private var inFlight = 0
    private var pollTask: Task<Void, Never>?
    /// When the last load started: while the push stream is connected the poll loads only after `chatFallback` seconds.
    private var loadedAt = Date.distantPast
    /// The stream said the chat changed while a load was under way: one more load when it ends.
    private var pushedAgain = false
    nonisolated static let chatFallback: TimeInterval = 15
    private var subs: Set<AnyCancellable> = []
    private var storeDirty = false
    private var voiceDirty = false
    /// What the derived values read from the Store, to work them out again only when one of these changed.
    private var deriveKey: DeriveKey?
    private var quotableCache: [String: (text: String?, ok: Bool)] = [:]
    /// The view's link handling, in a box the OpenURLAction holds (not the model itself).
    private final class LinkBox { var handler: ((URL) -> OpenURLAction.Result)? }
    private let links: LinkBox
    /// One OpenURLAction for the chat's whole life: a new one on every build changed the environment of every message.
    private let linkAction: OpenURLAction

    private struct DeriveKey: Equatable {
        var me: String?
        var multiplayer: Bool
        var people: [String: PersonItem]
        var prompt: String?
        var createdAt: Double?
        var updatedAt: Double?
        var owner: String?
        /// "Steps in the chat" and whether the agent works now (since when): the fold of finished turns.
        var steps: String?
        var live: Bool
        var liveSince: Double?
    }

    init(taskId: String, store: Store) {
        self.taskId = taskId
        self.store = store
        // Once per open task (the memory copy, else the saved file).
        events = ChatCache.get(taskId) ?? []
        draftBox = DraftBox(taskId: taskId)
        files = AttachmentDraft()
        let box = LinkBox()
        links = box
        linkAction = OpenURLAction { url in box.handler?(url) ?? .systemAction }
        live = AgentText.of(taskId)
        quote = QuoteDrafts.get(taskId)
        #if DEBUG
        if let t = UserDefaults.standard.string(forKey: "demoStreaming"), !t.isEmpty { AgentText.demo(taskId, t) }
        #endif
        seen = snapshot()
        deriveKey = key()
        d = compute()
        // The Store and the voice messages publish *before* they change: read them on the next turn of the main loop,
        // once for all changes made in one go.
        store.objectWillChange.sink { [weak self] _ in self?.storeWillChange() }.store(in: &subs)
        VoiceOutbox.shared.objectWillChange.sink { [weak self] _ in self?.voiceWillChange() }.store(in: &subs)
        // The push stream (LiveStream.swift): this task's chat changed (object: its id), or the stream connected again
        // (object: nil). Delivered on the main queue, where the stream posts it.
        NotificationCenter.default.publisher(for: LiveStream.taskChanged).sink { [weak self] n in
            guard let self else { return }
            if let id = n.object as? String, id != self.taskId { return }
            self.pushed()
        }.store(in: &subs)
        // The text's end can come after the load that brought its message: it goes at once then.
        live.onEnd = { [weak self] in
            guard let self else { return }
            self.live.settle(self.events)
        }
    }

    /// The chat's link handling (OpenURLAction), the same object on every build.
    func openURL(_ handler: @escaping (URL) -> OpenURLAction.Result) -> OpenURLAction {
        links.handler = handler
        return linkAction
    }

    func setLinks(_ handler: @escaping (URL) -> OpenURLAction.Result) { links.handler = handler }

    // MARK: The Store and the voice outbox

    private func storeWillChange() {
        guard !storeDirty else { return }
        storeDirty = true
        Task { @MainActor [weak self] in
            guard let self else { return }
            self.storeDirty = false
            let s = self.snapshot()
            let k = self.key()
            guard s != self.seen || k != self.deriveKey else { return }
            // The task on screen needs the person or finished: one tap (never for the first load, never off screen).
            if self.loaded, self.pollTask != nil, Haptics.turnEnded(before: self.seen.task, after: s.task) { Haptics.success() }
            let stepsChanged = s.me?.chatSteps != self.seen.me?.chatSteps
            let justStarted = self.seen.starting && !s.starting
            // The Store's own changes come animated (its publish); the chat follows them the same way.
            withAnimation(.snappy) {
                if s != self.seen { self.seen = s }
                if k != self.deriveKey { self.deriveKey = k; self.derive() }
            }
            if (stepsChanged && self.loaded) || (justStarted && !self.loaded) { await self.load() }
        }
    }

    private func voiceWillChange() {
        guard !voiceDirty else { return }
        voiceDirty = true
        Task { @MainActor [weak self] in
            guard let self else { return }
            self.voiceDirty = false
            self.derive()
        }
    }

    private func snapshot() -> ChatStoreView {
        ChatStoreView(task: store.task(taskId), me: store.me, offline: store.offline, people: store.people, places: store.places,
                      browser: store.hasBrowser, bot: store.bot(taskId), flash: store.flash, sharedInto: store.sharedInto,
                      paired: store.pairing != nil, tabs: ChatHistory.tabs(store.task(taskId), store.tasks),
                      fullContext: store.personal?.fullContext == true, starting: store.isStarting(taskId))
    }

    private func key() -> DeriveKey {
        let t = store.task(taskId)
        return DeriveKey(me: store.me?.person, multiplayer: store.multiplayer, people: store.multiplayer ? store.people : [:],
                         prompt: t?.prompt, createdAt: t?.createdAt, updatedAt: t?.createdAt == nil ? t?.updatedAt : nil, owner: t?.owner,
                         steps: store.me?.chatSteps, live: Self.live(t), liveSince: Self.live(t) ? t?.turnStartedAt : nil)
    }

    /// The agent works on this task now: its turn never folds.
    nonisolated static func live(_ t: TaskItem?) -> Bool { t?.busy == true || t?.status == "working" }

    // MARK: Events

    /// Works the derived values out again (one pass); publishes only when something changed.
    func derive() {
        let next = Perf.interval("chat derive") { compute() }
        if next != d { d = next }
    }

    /// A queued reply's Cancel: hidden at once. The next load must bring the server's whole chat (not a 304), so a
    /// failed Cancel shows it again.
    func hide(_ id: String) {
        etag = nil
        // A load already under way carries the old ETag; its answer must not count (or bring the ETag back).
        generation += 1
        withAnimation {
            events.removeAll { $0.id == id }
            derive()
        }
    }

    /// The person sent something from this phone (the chat scrolls to it).
    func didSend() { sent += 1 }

    /// The chat's poll every 2.5 s: one loop, a load at a time (a load still under way skips its turn); a running loop
    /// is replaced, so there is never more than one (#1322).
    func startPoll() {
        draftBox.live = true
        // The push stream brings this chat's agent text as it writes it.
        store.watchChat(taskId)
        pollTask?.cancel()
        pollTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(2.5))
                guard !Task.isCancelled, let self else { return }
                guard self.inFlight == 0 else { continue }
                // The stream says when the chat changed: the poll only catches what it might have missed.
                if self.store.streaming, Date().timeIntervalSince(self.loadedAt) < ChatModel.chatFallback { continue }
                await self.turn()
            }
        }
    }

    /// One load of the poll or the stream, then the chat counts as read.
    private func turn() async {
        await load()
        if loaded, let t = store.task(taskId), store.isUnread(t) { await store.markSeen(t, unread: false) }
    }

    /// The push stream said this chat changed: it loads now while it is on screen (a load under way loads once more
    /// when it ends, so the change is never missed).
    private func pushed() {
        guard pollTask != nil else { return }
        if inFlight > 0 { pushedAgain = true; return }
        Task { @MainActor [weak self] in await self?.turn() }
    }

    /// The chat left the screen: the poll stops, and the link handler (it holds the view) is let go.
    func stopPoll() {
        pollTask?.cancel()
        pollTask = nil
        links.handler = nil
        draftBox.live = false
    }

    /// Server-folded turns loaded on demand (`GET /api/tasks/:id/events?fold=<foldId>`).
    @Published var loadedFolds: [String: [ChatRow]] = [:]
    @Published var loadingFolds: Set<String> = []
    private var loadedFolded = false

    func loadFold(_ foldId: String) async {
        guard let api = store.api, loadedFolds[foldId] == nil, !loadingFolds.contains(foldId) else { return }
        loadingFolds.insert(foldId)
        defer { loadingFolds.remove(foldId) }
        do {
            let evs = try await api.foldEvents(taskId, fold: foldId)
            var grouped: [ChatRow] = []
            for e in evs {
                if e.kind == "tool", e.quiet == true { continue }
                if ToolSteps.isLiveThought(e) { continue }
                let liveSub = TurnFold.isRunningSubagent(e)
                if ToolSteps.isStep(e), !liveSub, case let .tools(list)? = grouped.last, !list.contains(where: TurnFold.isRunningSubagent) {
                    grouped[grouped.count - 1] = .tools(list + [e])
                } else {
                    grouped.append(ToolSteps.isStep(e) ? .tools([e]) : .event(e))
                }
            }
            loadedFolds[foldId] = grouped
        } catch {
            loadedFolds[foldId] = []
        }
    }

    func load() async {
        guard let api = store.api else { return }
        // A new task this phone is still creating (POST /api/tasks in flight) is not on the server yet: wait for
        // `finishStarting` or the list to carry it instead of firing a 404.
        if store.isStarting(taskId) { return }
        let signpost = Perf.begin("chat load")
        defer { Perf.end("chat load", signpost) }
        generation += 1
        let gen = generation
        inFlight += 1
        loadedAt = Date()
        let started = loadedAt
        defer {
            inFlight -= 1
            if inFlight == 0, pushedAgain {
                pushedAgain = false
                if pollTask != nil { Task { @MainActor [weak self] in await self?.turn() } }
            }
        }
        do {
            // Only once the model has the server's chat: an etag of its own (a copy from the cache has none).
            let cacheRound = ChatCache.round
            let wantFolded = (ChatSteps(rawValue: store.me?.chatSteps ?? "") ?? .fold) == .fold
            let useEtag = loaded && !events.isEmpty && wantFolded == loadedFolded ? etag : nil
            let got = try await api.events(taskId, etag: useEtag, folded: wantFolded)
            loadedFolded = wantFolded
            // A newer load started meanwhile: its answer counts, not this older one.
            guard gen == generation else { return }
            if etag != got.etag { etag = got.etag }
            guard var list = got.events else {
                // Unchanged (304): nothing to decode or build again. A reply or voice message sent meanwhile may already be in it.
                settleOutbox()
                VoiceOutbox.shared.settle(taskId: taskId, events: events)
                live.settle(events, loadStarted: started)
                if error != nil { error = nil }
                if loadError != nil { loadError = nil }
                return
            }
            #if DEBUG
            // `-demoVoiceBubbles 1`: the voice bubble's states at the end of the chat (screenshots).
            if UserDefaults.standard.bool(forKey: "demoVoiceBubbles") { list += VoiceBubble.demoEvents }
            #endif
            // Fades in only when there was nothing on screen; over a saved copy the chat changes in place.
            let fade = !loaded && events.isEmpty
            let changed = list != events
            withAnimation(fade ? .easeOut(duration: 0.2) : nil) {
                if changed { events = list }
                if !loaded { loaded = true }
                settleOutbox()
                if changed { derive() }
                // The text on its way gives its place to its message in this same update (no flash, no jump).
                live.settle(list, loadStarted: started)
            }
            VoiceOutbox.shared.settle(taskId: taskId, events: list)
            // A server switch or Disconnect (ChatCache.clear) ran meanwhile: the old server's chat is not cached again.
            if ChatCache.current(cacheRound) { ChatCache.set(taskId, list, updatedAt: store.task(taskId)?.updatedAt) }
            if error != nil { error = nil }
            if loadError != nil { loadError = nil }
        } catch {
            guard gen == generation else { return }
            // A load the view itself ended (it closed) is no failure.
            if error is CancellationError { return }
            // A new task this phone just started (it opens with its own id at once) may not be on the server yet: its
            // 404 is "not there yet", not an error; the next poll reads it (#1106). Its "seen" waits for that too.
            if case APIError.http(404, _) = error, !loaded, store.isRecentlyStarted(taskId) || store.task(taskId) != nil { return }
            let message = error.localizedDescription
            // Into the bug report's error log once per failure, not every 2.5 s while it lasts.
            if self.error != message { ErrorLog.add(ChatLoad.logLine(taskId: taskId, loaded: loaded, error: error)) }
            if self.error != message { self.error = message }
            if !loaded, loadError != message { loadError = message }
        }
    }

    /// A sent reply leaves the outbox when the chat from Taskdesk shows it.
    private func settleOutbox() {
        guard !outbox.isEmpty else { return }
        let n = events.filter { $0.kind == "user" && $0.by != "orchestrator" && $0.by != "system" }.count
        let texts = Set(events.filter { $0.kind == "user" }.compactMap { $0.text?.trimmingCharacters(in: .whitespacesAndNewlines) })
        let gone = { (o: ChatOutgoing) in texts.contains(o.event.text ?? "") || (o.accepted && n > o.before) }
        // Only when one goes: a write to the state builds the chat again, also when nothing changed.
        if outbox.contains(where: gone) { outbox.removeAll(where: gone) }
    }

    // MARK: The one pass

    nonisolated static let localPrefix = "local-"

    /// Everything in `ChatDerived`, the same rules as before (web/dock.ts for the dock and the answers).
    private func compute() -> ChatDerived {
        let events = Stacks.applyingClosed(self.events, closed: closedStacks)
        let me = store.me?.person
        let multiplayer = store.multiplayer
        let task = store.task(taskId)
        var out = ChatDerived()

        // This task's voice messages that the chat from Taskdesk does not show yet.
        let shownVoice = Set(events.compactMap { $0.voice?.id })
        let myVoice = VoiceOutbox.shared.items(for: taskId).filter { $0.voiceId.map { !shownVoice.contains($0) } ?? true }
        out.myVoice = myVoice
        out.voiceItems = Dictionary(myVoice.map { ($0.event.id, $0) }, uniquingKeysWith: { a, _ in a })

        // The open question cards a voice message on its way answers (web/dock.ts `voiceAnswered`): Taskdesk marks the
        // card only when the transcript is ready, so until then it already counts as answered and moves into the chat.
        var voiceAnswered: Set<String> = []
        if let last = events.lastIndex(where: { $0.kind == "user" && $0.explain != true && $0.by != "system" && $0.by != "orchestrator" && $0.voice?.state == "pending" }) {
            voiceAnswered = Set(events[..<last].filter { $0.kind == "ask" && $0.answered != true && $0.closed == nil && $0.proposal == nil }.map(\.id))
        }
        // A Bot takeover offer shows only to the person it is offered to (Takeover.shown); every other card to everyone.
        let shownToMe = { (e: ChatEvent) in e.proposal == nil || Takeover.shown(e.proposal, me: me) }
        let replied = repliedCards
        let openAsks = events.filter { $0.kind == "ask" && $0.answered != true && !replied.contains($0.id) && !voiceAnswered.contains($0.id) && shownToMe($0) }
        out.noOpenAsks = openAsks.isEmpty

        // The dock (docs/cards.md §1).
        let dockAsks = openAsks.filter { $0.proposal == nil && $0.closed == nil && $0.deciding != true }
        out.focusedAsk = dockAsks.last
        out.dockProposal = openAsks.last { $0.proposal != nil && $0.closed == nil && $0.deciding != true }
        // The open done card: the newest done card that no person message came after (other than a question only,
        // mode "wait", an Explain, a question the agent only answered: `asks`, or a voice message in which nothing
        // was said: `DockRules.movesOn`) and whose next step was not chosen (web/dock.ts `openDoneOf`).
        if let i = events.lastIndex(where: { $0.kind == "done" }) {
            let d = events[i]
            if d.chosen == nil, !replied.contains(d.id) {
                let after = events[(i + 1)...].contains { DockRules.movesOn($0) }
                if !after { out.dockDone = d }
            }
        }
        if dockAsks.isEmpty { out.dockStack = Stacks.openStack(events) }
        if !dockAsks.isEmpty {
            out.dockIds = Set(dockAsks.map(\.id) + [out.dockProposal?.id].compactMap { $0 })
        } else if let st = out.dockStack {
            out.dockIds = [st.id]
        } else {
            out.dockIds = Set([out.dockProposal?.id, out.dockDone?.id].compactMap { $0 })
        }

        // What each answered question card was answered with: the next message of a person after it, read as the
        // picked option(s) and the note, or as a written answer (web/dock.ts `cardAnswers`).
        var asked: [String: PastAnswer] = [:]
        var open: [ChatEvent] = []
        for e in events {
            if e.kind == "ask", e.answered == true, e.byOrchestrator != true, e.closed == nil, e.proposal == nil { open.append(e) }
            else if e.kind == "user", e.by != "system", e.by != "orchestrator", e.explain != true, !open.isEmpty {
                let t = Attachments.split(e.text ?? "").body
                // A side question the card stayed open for (stamped `asks`) answers no card: the pick after it does.
                var left: [ChatEvent] = []
                for a in open {
                    if e.asks == true, PastAnswer.sideQuestion(card: a, text: t) { left.append(a); continue }
                    asked[a.id] = PastAnswer.read(eventId: e.id, options: a.options ?? [], text: t)
                }
                open = left
            }
        }
        out.askAnswers = asked

        // The message that picked a past done card's next step(s), and the note with it (web/dock.ts `doneAnswers`).
        var dones: [String: PastAnswer] = [:]
        var waiting: ChatEvent? = nil
        for e in events {
            if e.kind == "done" { waiting = (e.chosen != nil || !(e.chosenMany ?? []).isEmpty) ? e : nil; continue }
            guard let d = waiting, e.kind == "user", e.by != "system", e.by != "orchestrator", e.explain != true else { continue }
            waiting = nil
            let steps = d.nextSteps ?? []
            let idx = (d.chosenMany ?? []).isEmpty ? [d.chosen ?? -1] : (d.chosenMany ?? [])
            let here = idx.compactMap { steps[safe: $0] }.filter { $0.kind != "new" && $0.kind != "remind" }
            let t = Attachments.split(e.text ?? "").body.trimmingCharacters(in: .whitespacesAndNewlines)
            var note: String? = nil
            if (t.components(separatedBy: "\n").first ?? "").range(of: "picked several next steps at once", options: .caseInsensitive) != nil {
                note = t.components(separatedBy: "\n\n").dropFirst().joined(separator: "\n\n")
            } else if here.count == 1 {
                let r = ((here[0].reply ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? here[0].label : here[0].reply!).trimmingCharacters(in: .whitespacesAndNewlines)
                if t == r || t.hasPrefix(r + "\n\n") { note = String(t.dropFirst(r.count)) }
            }
            if let n = note {
                let clean = n.components(separatedBy: "\n\n").filter { b in
                    // Taskdesk's own line (server routes/tasks.ts), in its older wording ("tasks") too.
                    let s = b.trimmingCharacters(in: .whitespaces)
                    return !(s.hasPrefix("(Started as their own chats") || s.hasPrefix("(Started as their own tasks"))
                }
                    .joined(separator: "\n\n").trimmingCharacters(in: .whitespacesAndNewlines)
                dones[d.id] = PastAnswer(eventId: e.id, text: t, picked: idx, note: clean)
            }
        }
        out.doneAnswers = dones

        // Messages that only picked an option of a card (with or without a note): the folded card shows them, so they
        // are not shown a second time as a bubble. A written answer stays a message of its own.
        let picks = Set(asked.values.filter { !$0.picked.isEmpty }.map(\.eventId) + dones.values.map(\.eventId))
        out.picks = picks

        // The task's prompt as the first message while the server's chat has no message of the person yet (a task this
        // phone or the computer just started): the chat shows it at once instead of after the server's first answer.
        // A task started with a voice message: its bubble (VoiceOutbox) shows instead, with the typed part.
        if let t = task, let p = t.prompt?.trimmingCharacters(in: .whitespacesAndNewlines), !p.isEmpty, myVoice.isEmpty,
           Date().timeIntervalSince1970 * 1000 - (t.createdAt ?? 0) < 600_000, // only a task started minutes ago
           !events.contains(where: { $0.kind == "user" && $0.by != "orchestrator" && $0.by != "system" }) {
            out.firstMessage = ChatEvent(id: Self.localPrefix + "first-" + t.id, at: t.createdAt ?? t.updatedAt, kind: "user", text: p, by: "person", mode: "continue", person: t.owner)
        }

        // The rows: the chat without the cards in the dock; tool calls in a row fold into one line.
        let pinned = out.dockIds
        var rows: [ChatRow] = []
        if let first = out.firstMessage { rows.append(.event(first)) }
        // An answered card stays where it was while it was open (at the bottom): right above the message that
        // answered it, not up above the text the agent wrote after asking.
        let isReply = { (e: ChatEvent) in e.kind == "user" && e.by != "orchestrator" }
        var held: [ChatRow] = []
        let lastReply = events.lastIndex(where: isReply)
        for (i, e) in events.enumerated() {
            if isReply(e), !held.isEmpty { rows += held; held = [] }
            if picks.contains(e.id), e.queued != true { continue }
            // A question on a card (CardQA.swift): the card shows it with its answer, not a bubble.
            if e.kind == "user", e.cardQ != nil, e.queued != true { continue }
            // The step list's own tool calls and tool loading (`quiet`): the steps line above the reply box shows the list.
            if e.kind == "tool", e.quiet == true { continue }
            // A thought that still runs is the working line ("Thinking"), not a second row labelled "Thought".
            if ToolSteps.isLiveThought(e) { continue }
            // Status lines and Taskdesk's messages in the person's place show as notes (NoteRow.swift), like on the web.
            guard !pinned.contains(e.id) else { continue }
            // Someone else's Bot takeover offer: not even folded (the activity row says what happened).
            if e.kind == "ask", !shownToMe(e) { continue }
            // Tool calls, the commands the person ran from a card and the orchestrator's notes share one step group,
            // as on the web and Android (web/chatitems.ts). A running subagent stays on its own row so it remains
            // visible when its turn folds.
            let liveSub = TurnFold.isRunningSubagent(e)
            if ToolSteps.isStep(e), !liveSub, case let .tools(list)? = rows.last, !list.contains(where: TurnFold.isRunningSubagent) {
                rows[rows.count - 1] = .tools(list + [e])
            } else if e.kind == "ask", e.answered == true || replied.contains(e.id) || voiceAnswered.contains(e.id), (lastReply.map { $0 > i } ?? false) || !outbox.isEmpty || !myVoice.isEmpty {
                held.append(.event(e))
            } else if e.kind == "stack", !(e.closed ?? "").isEmpty || !(e.cards ?? []).contains(where: Stacks.waiting) {
                held.append(.event(e))
            } else {
                rows.append(ToolSteps.isStep(e) ? .tools([e]) : .event(e))
            }
        }
        rows += held
        for o in outbox { rows.append(.event(o.event)) }
        for v in myVoice { rows.append(.event(v.event)) }
        out.rows = rows

        // Multiplayer: who answered each question card when it was someone else, and who typed each message.
        if multiplayer {
            var by: [String: String] = [:]
            var waitingIds: [String] = []
            for e in events {
                if e.kind == "ask", e.answered == true, e.byOrchestrator != true { waitingIds.append(e.id) }
                else if e.kind == "user", e.by == "person", !waitingIds.isEmpty {
                    if let p = e.person, p != me, let n = store.personName(p) { for id in waitingIds { by[id] = n } }
                    waitingIds = []
                }
            }
            out.answeredBy = by
            var authors: [String: String] = [:]
            for e in events where e.kind == "user" && e.by == "person" {
                if let p = e.person, p != me, let n = store.personName(p) { authors[e.id] = n }
            }
            out.authors = authors
        }

        // The messages a reply can quote: the agent's and the people's as the chat shows them (no picks, no system
        // lines, no reply that is still on its way). The excerpt (a regex) once per message text, not on every build.
        var quotable: Set<String> = []
        var cache: [String: (text: String?, ok: Bool)] = [:]
        for r in rows {
            guard case let .event(e) = r, !e.id.hasPrefix(Self.localPrefix), !e.id.hasPrefix(VoiceOutbox.prefix) else { continue }
            guard e.kind == "assistant" || (e.kind == "user" && e.by != "system" && e.by != "orchestrator" && !picks.contains(e.id)) else { continue }
            let ok: Bool
            if let c = quotableCache[e.id], c.text == e.text { ok = c.ok } else { ok = !Quotes.excerpt(e.text ?? "").isEmpty }
            cache[e.id] = (e.text, ok)
            if ok { quotable.insert(e.id) }
        }
        quotableCache = cache
        out.quotable = quotable
        // The person's "Steps in the chat" (TurnFold.swift): finished turns fold into one line, or steps leave the chat.
        let stepsMode = ChatSteps(rawValue: store.me?.chatSteps ?? "") ?? .fold
        let isLive = Self.live(task)
        let foldedRows = TurnFold.rows(rows, mode: stepsMode, live: isLive, liveSince: task?.turnStartedAt)
        out.rows = foldedRows
        out.turnFiles = TurnFold.turnFiles(rows, shown: foldedRows, live: isLive, liveSince: task?.turnStartedAt)

        out.replyCount = events.filter { $0.kind == "user" && $0.by != "orchestrator" && $0.by != "system" }.count
        out.lastIsAssistant = events.last(where: { ["user", "ask", "done", "assistant"].contains($0.kind) })?.kind == "assistant"
        out.turnStarting = events.last(where: { ["user", "assistant", "ask", "done", "tool"].contains($0.kind) }).map { $0.kind == "user" } ?? true
        out.sentAfterCard = out.openCardId.map { CardFold.sentAfter(events, card: $0) } ?? 0
        out.replies = Cites.repliesTo(events)
        out.cites = Cites.resolveAll(events, me: me) { store.personName($0) ?? $0 }
        return out
    }
}

/// Layout values the chat needs only inside its actions (where to scroll, whether a page of earlier messages may
/// load): a plain class held in @State, so a change (each keyboard frame, each scroll frame) never builds the chat
/// again. What the screen shows from them is kept as small yes/no state (`cardInSight`).
final class ChatLayout {
    /// The height the screen gives the chat (below the top bar, above the keyboard).
    var viewHeight: CGFloat = 700
    /// The reply box with the dock line and the steps.
    var insetHeight: CGFloat = 0
    var dockHeight: CGFloat = 0
    /// The open card's top and the chat's end, in the scroll view.
    var cardTop: CGFloat = 0
    var bottomY: CGFloat = 0
    var spinnerNear = false
    /// The chat is scrolled to its very bottom (ChatScroll.atBottom; TaskDetailView.setAtEnd keeps it).
    var atEnd = true
    /// Earlier pages load only after the chat first scrolled to its newest part (not while it lays out at the top).
    var pagingReady = false
    /// While earlier messages load: the row that was at the top, so the chat stays on it.
    var earlierAnchor: String?

    /// Where the visible chat ends (the top of the reply box).
    var sightLine: CGFloat { viewHeight - insetHeight - 4 }

    /// The person is at the very bottom of the chat: new messages scroll into view. Scrolled up even a little (to
    /// read an older message, or the open card), the chat stays where it is (web/chatscroll.ts).
    func atNewest(card: Bool) -> Bool { atEnd }
}

/// Builds its content again when `object` changes, and only that part of the screen (the composer observes the
/// attachments and the dictations this way).
struct Observing<Object: ObservableObject, Content: View>: View {
    @ObservedObject var object: Object
    @ViewBuilder var content: () -> Content
    var body: some View { content() }
}
