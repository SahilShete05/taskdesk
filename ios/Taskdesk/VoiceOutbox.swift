import AVFoundation
import SwiftUI
import os

private let log = Logger(subsystem: "dev.taskdesk.mobile", category: "voice")

/// One task's sends go one after the other, as in WhatsApp: a text typed while a voice message or a file still uploads
/// reaches Taskdesk after it, so the chat's order is always the order things were sent (web/optimistic.ts
/// afterPrevious, Android Store.inOrder). A failed send lets the next one go.
@MainActor
enum SendOrder {
    private static var tails: [String: Task<Void, Never>] = [:]

    static func run(_ taskId: String, _ body: @escaping @MainActor () async throws -> Void) async throws {
        let prev = tails[taskId]
        let job = Task { @MainActor () async throws -> Void in
            await prev?.value
            try await body()
        }
        let tail = Task { @MainActor in _ = try? await job.value }
        tails[taskId] = tail
        defer { if tails[taskId] == tail { tails[taskId] = nil } }
        try await job.value
    }
}

/// Voice messages on their way to Taskdesk, as in WhatsApp: the person taps Send and is done. The recording uploads
/// (POST /api/voice), then goes out as a reply or as a new task with its id; Taskdesk transcribes it afterwards, and the
/// chat's voice bubble shows the text when it is ready (server voice.ts).
/// - Lives outside the task's screen: the upload goes on when the person leaves the chat.
/// - Network errors are tried again a few times. When it still fails, the item stays as "Not sent" with Retry and
///   Delete, and its WAV stays on disk (also across an app restart), so a recording is never lost.
/// - An item leaves when the chat from Taskdesk shows the message (`settle`), or a while after it was sent.
@MainActor
final class VoiceOutbox: ObservableObject {
    static let shared = VoiceOutbox()
    /// The local chat event of an item: "local-" like every unsent message (TaskDetailView shows it faded).
    nonisolated static let prefix = "local-voice-"

    struct Item: Codable, Identifiable, Equatable {
        let id: String
        let taskId: String
        /// The WAV's file name in `dir`.
        let file: String
        /// What was typed in the box (with the attachments' lines); may be empty.
        let typed: String
        let askId: String?
        let seconds: Double
        let at: Double
        let person: String?
        /// Set once the upload went through (the reply or the create can then be tried again without a new upload).
        var voiceId: String?
        /// Taskdesk has the message; the item only waits for the chat to show it.
        var sent = false
        /// Why it was not sent; nil while it is on its way.
        var failed: String?
        /// The item starts a task (New task): how.
        var newTask: NewTask?
        /// Dictated text sent before it was ready (DictationJobs): the chat shows a plain message, no audio.
        var asText: Bool?
        /// With `asText`: this phone makes the text (Apple's speech to text) before it goes out; `heard` is the live
        /// text, which tells the language.
        var onDevice: Bool?
        var heard: String?
        /// The saved server it was recorded for (Servers.swift); it goes only there, also after a switch. nil: an
        /// older build's item (the current server).
        var sid: String?

        struct NewTask: Codable, Equatable {
            var cwd: String
            var place: String?
            var incognito: Bool
            /// The model picked on New task and its options (nil: the default model).
            var provider: String? = nil
            var model: String? = nil
            var traits: ModelOptions.Traits? = nil
            /// New task in a project (Projects.swift): the task goes into it.
            var projectId: String? = nil
        }

        var event: ChatEvent {
            ChatEvent(id: VoiceOutbox.prefix + id, at: at, kind: "user", text: typed, by: "person", mode: "continue", person: person,
                      voice: ChatEvent.VoiceInfo(id: voiceId ?? "", seconds: seconds, state: "pending", asText: asText))
        }
    }

    @Published private(set) var items: [Item] = [] {
        didSet { if items != oldValue { save() } }
    }

    /// Application Support, not tmp: iOS may empty tmp while the app is closed, and an unsent recording must stay.
    static let dir: URL = {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        let d = base.appendingPathComponent("VoiceOutbox", isDirectory: true)
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d
    }()

    private static var listFile: URL { dir.appendingPathComponent("outbox.json") }

    /// A new, unique file for a recording to send.
    static func newFile() -> URL { dir.appendingPathComponent("voice-\(UUID().uuidString).wav") }

    private init() {
        guard let data = try? Data(contentsOf: Self.listFile), var list = try? JSONDecoder().decode([Item].self, from: data) else { return }
        // The app closed while some were on their way: they wait for Retry (the reply is idempotent per voice id).
        list.removeAll { $0.sent }
        for i in list.indices where list[i].failed == nil { list[i].failed = tr("Not sent: the app closed.") }
        list.removeAll { !FileManager.default.fileExists(atPath: Self.dir.appendingPathComponent($0.file).path) && $0.voiceId == nil }
        items = list
    }

    private func save() {
        do { try JSONEncoder().encode(items).write(to: Self.listFile, options: .atomic) } catch { log.error("Voice outbox not saved: \(error.localizedDescription, privacy: .public)") }
    }

    func items(for taskId: String) -> [Item] { items.filter { $0.taskId == taskId } }
    func item(event id: String) -> Item? { items.first { Self.prefix + $0.id == id } }
    var unsentNewTasks: [Item] { items.filter { $0.newTask != nil && $0.failed != nil } }

    /// Takes a finished recording (Dictation.finishRecording) and sends it in the background. `onFail` runs when it
    /// finally failed (the caller puts back what it took away, e.g. an answered card).
    /// `asText`: dictated text, sent before it was ready (DictationJobs.take): with Taskdesk transcribing, Taskdesk waits
    /// for the text; with Apple's speech to text on this phone, the phone makes it first. `voiceId`: already uploaded.
    func send(taskId: String, file: URL, typed: String, askId: String? = nil, newTask: Item.NewTask? = nil, store: Store,
              asText: Bool = false, heard: String = "", voiceId: String? = nil, onFail: (@MainActor (String) -> Void)? = nil) {
        var item = Item(id: UUID().uuidString, taskId: taskId, file: file.lastPathComponent, typed: typed, askId: askId,
                        seconds: Self.seconds(of: file), at: Date().timeIntervalSince1970 * 1000, person: store.me?.person, newTask: newTask)
        if asText {
            item.asText = true
            item.onDevice = SpeechToText.onDevice
            item.heard = heard
            if !SpeechToText.onDevice { item.voiceId = voiceId }
        }
        item.sid = store.pairing?.id
        items.append(item)
        Task { await run(item.id, store: store, onFail: onFail) }
    }

    func retry(_ id: String, store: Store) {
        guard let i = items.firstIndex(where: { $0.id == id }), items[i].failed != nil else { return }
        items[i].failed = nil
        Task { await run(id, store: store, onFail: nil) }
    }

    /// Delete: the recording is dropped for good.
    func discard(_ id: String) {
        guard let it = items.first(where: { $0.id == id }) else { return }
        try? FileManager.default.removeItem(at: Self.dir.appendingPathComponent(it.file))
        items.removeAll { $0.id == id }
    }

    /// The chat from Taskdesk is in: the messages it shows leave the outbox.
    func settle(taskId: String, events: [ChatEvent]) {
        let shown = Set(events.compactMap { $0.kind == "user" ? $0.voice?.id : nil })
        guard !shown.isEmpty else { return }
        // Only when one went: `items` is @Published, and the chat calls this on every poll.
        let gone: (Item) -> Bool = { $0.taskId == taskId && $0.voiceId.map(shown.contains) == true }
        if items.contains(where: gone) { items.removeAll(where: gone) }
    }

    private func run(_ id: String, store: Store, onFail: (@MainActor (String) -> Void)?) async {
        guard var api = store.api else { fail(id, APIError.notPaired.errorDescription ?? tr("Not connected yet."), store: store, onFail: onFail); return }
        // Recorded for another saved server than the one the app is on now: it goes there, with that server's token.
        // A server on the Taskdesk network is reached only while the app is on it (one node at a time): it waits.
        if let sid = items.first(where: { $0.id == id })?.sid, sid != api.pairing.id {
            guard let p = Pairing.load(id: sid), p.mesh == nil else {
                fail(id, tr("Not sent: switch to its server to send it."), store: store, onFail: onFail)
                return
            }
            api = API(pairing: p)
        }
        do {
            guard let first = items.first(where: { $0.id == id }) else { return }
            // In the task's send order: a message typed after this one waits for its upload (SendOrder).
            try await SendOrder.run(first.taskId) { try await self.deliver(id, api: api, store: store) }
            guard let it = items.first(where: { $0.id == id }) else { return }
            // Taskdesk has the recording and the message: the local copy of the audio is no longer needed.
            try? FileManager.default.removeItem(at: Self.dir.appendingPathComponent(it.file))
            update(id) { $0.sent = true }
            // The chat normally shows it within a second (settle); this is only for a screen that was closed. Text made on
            // this phone went out as a plain message (no recording id to settle by): it leaves once the chat reloaded.
            if it.onDevice == true { items.removeAll { $0.id == id }; return }
            Task { try? await Task.sleep(for: .seconds(30)); items.removeAll { $0.id == id && $0.sent } }
        } catch {
            log.error("Voice message not sent: \(error.localizedDescription, privacy: .public)")
            fail(id, error.localizedDescription, store: store, onFail: onFail)
        }
    }

    /// The upload and the reply (or the new task) of one item.
    private func deliver(_ id: String, api: API, store: Store) async throws {
        guard var it = items.first(where: { $0.id == id }) else { return }
        // Dictated text made on this phone: Apple's speech to text and the clean-up, then a plain message.
        if it.asText == true, it.onDevice == true {
            let said = try await DictationJobs.deviceText(file: Self.dir.appendingPathComponent(it.file), heard: it.heard ?? "", api: api)
            let text = [it.typed.trimmingCharacters(in: .whitespacesAndNewlines), said].filter { !$0.isEmpty }.joined(separator: "\n\n")
            guard !text.isEmpty else { throw APIError.http(0, tr("Nothing heard")) }
            if let n = it.newTask {
                let taskId = it.taskId
                let created = try await Self.retrying { try await api.newTask(prompt: text, cwd: n.incognito ? "" : n.cwd, place: n.place, id: taskId, incognito: n.incognito, provider: n.provider, model: n.model, traits: n.traits, projectId: n.projectId) }
                store.finishStarting(taskId, task: created)
                _ = await store.refresh()
            } else {
                let taskId = it.taskId, askId = it.askId
                try await Self.retrying { try await store.mutate(taskId, .reply("continue")) { try await api.reply(taskId, text: text, mode: "continue", askId: askId) } }
                await store.refresh()
            }
            return
        }
        if it.voiceId == nil {
            let wav = try Data(contentsOf: Self.dir.appendingPathComponent(it.file))
            // One key per recording: a try whose answer was lost saves it once (server/idempotency.ts).
            let up = try await Self.retrying { try await api.voice(wav: wav, key: "voice:\(id)") }
            it.voiceId = up.id
            update(id) { $0.voiceId = up.id }
        }
        guard let voiceId = it.voiceId else { return }
        if let n = it.newTask {
            let typed = it.typed, taskId = it.taskId, asText = it.asText == true
            let created = try await Self.retrying {
                try await api.newTask(prompt: typed, cwd: n.incognito ? "" : n.cwd, place: n.place, id: taskId, incognito: n.incognito, voice: voiceId, voiceText: asText, provider: n.provider, model: n.model, traits: n.traits, projectId: n.projectId)
            }
            store.finishStarting(taskId, task: created)
            _ = await store.refresh()
        } else {
            let typed = it.typed, taskId = it.taskId, askId = it.askId, asText = it.asText == true
            try await Self.retrying {
                try await store.mutate(taskId, .reply("continue")) {
                    try await api.reply(taskId, text: typed, mode: "continue", askId: askId, voice: voiceId, voiceText: asText)
                }
            }
            await store.refresh()
        }
    }

    private func fail(_ id: String, _ message: String, store: Store, onFail: (@MainActor (String) -> Void)?) {
        update(id) { $0.failed = message }
        if let it = items.first(where: { $0.id == id }), it.newTask != nil {
            // The task did not start: out of the list again; New task keeps the recording to send again.
            store.drop(it.taskId)
            store.failure = tr("The chat did not start: {message} Your recording is kept in New chat.", ["message": message])
        }
        onFail?(message)
    }

    private func update(_ id: String, _ change: (inout Item) -> Void) {
        guard let i = items.firstIndex(where: { $0.id == id }) else { return }
        change(&items[i])
    }

    /// Tries a call again on a network error or a server error (5xx), at most 4 times in about 10 s. Other errors
    /// (a refused request, offline view-only) end at once.
    static func retrying<T>(_ call: () async throws -> T) async throws -> T {
        var delay = 1.0
        var attempt = 1
        while true {
            do { return try await call() } catch {
                guard attempt < 4, retryable(error) else { throw error }
                try? await Task.sleep(for: .seconds(delay))
                delay *= 2
                attempt += 1
            }
        }
    }

    private static func retryable(_ error: Error) -> Bool {
        switch error as? APIError {
        case .offline: return true
        case let .http(code, _): return code >= 500 || code == 0
        default: return false
        }
    }

    /// The recording's length (the bubble shows it at once; Taskdesk's own count replaces it).
    static func seconds(of url: URL) -> Double {
        guard let f = try? AVAudioFile(forReading: url), f.fileFormat.sampleRate > 0 else { return 0 }
        return Double(f.length) / f.fileFormat.sampleRate
    }
}
