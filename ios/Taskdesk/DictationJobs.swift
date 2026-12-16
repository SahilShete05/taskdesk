import SwiftUI
import os

private let log = Logger(subsystem: "dev.taskdesk.mobile", category: "dictation")

/// Dictation into a box (the reply box, New task), as on the web (web/voicetext.ts): the mic records, ■ stops it and
/// the text comes into the box to edit; Send while it is still being written down sends the text once it is ready
/// (VoiceOutbox with `asText`: the chat shows a plain message, no audio).
/// The speech goes the way the person picked (Settings › Voice › Speech service): Taskdesk transcribes the uploaded
/// recording and cleans it up (server voice.ts), or Apple's speech to text on this phone with Taskdesk's clean-up.
/// The jobs live here, not in a screen: leaving the task keeps them. A text no screen shows goes into the box's saved
/// draft.
@MainActor
final class DictationJobs: ObservableObject {
    static let shared = DictationJobs()

    struct Job: Identifiable {
        let id = UUID()
        /// A task id, or `DictationJobs.newTask`.
        let box: String
        /// The WAV in VoiceOutbox.dir (Dictation.finishRecording).
        let file: URL
        /// The live text while recording: tells German from English for Apple's speech to text.
        let heard: String
        let onDevice: Bool
        /// The box's text before the new text (it goes in at the end): the clean-up reads it to write names and terms
        /// the way the box does.
        let before: String
        /// Taskdesk's recording once uploaded (Taskdesk transcribes).
        var voiceId: String?
        /// Send took it: its text goes nowhere else.
        var taken = false
    }

    static let newTask = "new"

    @Published private(set) var jobs: [Job] = []
    @Published private(set) var errors: [String: String] = [:]
    private var shown: [String: @MainActor (String) -> Void] = [:]

    /// A recording whose text could not be written down (upload, server error, too long): it stays on disk for Try
    /// again until it works or the person closes the error (#3122). In memory only.
    private struct Failed { let file: URL; let heard: String; let before: String; let api: API?; let keep: @MainActor (String) -> Void }
    private var failed: [String: [Failed]] = [:]

    func working(_ box: String) -> Bool { jobs.contains { $0.box == box && !$0.taken } }

    /// Combined live preview text of jobs still being transcribed for `box` (shown in grey until the final text replaces it).
    func preview(_ box: String) -> String {
        jobs.filter { $0.box == box && !$0.taken }
            .map { $0.heard.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
            .joined(separator: " ")
    }

    /// Starts writing down a finished recording for a box. `keep`: where the text goes when no screen shows the box.
    func start(box: String, file: URL, heard: String, before: String = "", api: API?, keep: @escaping @MainActor (String) -> Void) {
        // A failed recording of this box keeps its error and Try again.
        if failed[box] == nil { errors[box] = nil }
        let job = Job(box: box, file: file, heard: heard, onDevice: SpeechToText.onDevice, before: String(before.suffix(1500)))
        jobs.append(job)
        Task {
            do {
                let said = try await self.text(of: job, api: api)
                self.finish(job.id, said: said, keep: keep)
            } catch {
                log.error("Dictation failed: \(error.localizedDescription, privacy: .public)")
                self.fail(job.id, error.localizedDescription, api: api, keep: keep)
            }
        }
    }

    /// The text could not be written down: the recording stays for Try again, unless Send or × took it meanwhile.
    private func fail(_ id: UUID, _ message: String, api: API?, keep: @escaping @MainActor (String) -> Void) {
        guard let i = jobs.firstIndex(where: { $0.id == id }) else { return }
        let job = jobs.remove(at: i)
        guard !job.taken else { return } // the outbox owns the recording now, or × deleted it
        failed[job.box, default: []].append(Failed(file: job.file, heard: job.heard, before: job.before, api: api, keep: keep))
        errors[job.box] = message
    }

    func canRetry(_ box: String) -> Bool { failed[box] != nil }

    /// Try again: the box's failed recordings are written down once more, in the order they were made.
    func retry(_ box: String) {
        let again = failed.removeValue(forKey: box) ?? []
        errors[box] = nil
        for f in again { start(box: box, file: f.file, heard: f.heard, before: f.before, api: f.api, keep: f.keep) }
    }

    private func finish(_ id: UUID, said: String?, keep: @MainActor (String) -> Void) {
        guard let i = jobs.firstIndex(where: { $0.id == id }) else { return }
        let job = jobs.remove(at: i)
        guard !job.taken else { return } // the outbox owns the recording now
        try? FileManager.default.removeItem(at: job.file)
        guard let said, !said.isEmpty else { return }
        if let put = shown[job.box] { put(said) } else { keep(said) }
    }

    private func text(of job: Job, api: API?) async throws -> String {
        if job.onDevice { return try await Self.deviceText(file: job.file, heard: job.heard, before: job.before, api: api) }
        guard let api else { throw APIError.notPaired }
        let wav = try Data(contentsOf: job.file)
        let up = try await VoiceOutbox.retrying { try await api.voice(wav: wav, key: "dictate:\(job.id.uuidString)", before: job.before) }
        if let i = jobs.firstIndex(where: { $0.id == job.id }) { jobs[i].voiceId = up.id }
        for _ in 0 ..< 30 {
            let r = try await api.voiceText(up.id)
            switch r.state {
            case "done": return r.text
            case "empty": return ""
            case "pending": continue
            default: throw APIError.http(0, r.error ?? tr("The transcription failed."))
            }
        }
        throw APIError.http(0, tr("The transcription takes too long."))
    }

    /// Apple's speech to text on this phone, then Taskdesk's clean-up (the raw text when that fails).
    static func deviceText(file: URL, heard: String, before: String = "", api: API?) async throws -> String {
        await LiveText.shared.refreshLanguages(api)
        let raw = try await AppleSpeech.transcribeAuto(file: file, chosen: LiveText.shared.locale, heard: heard, languages: LiveText.shared.speechLanguages) { _ in }
        guard !raw.isEmpty else { return "" }
        return ((try? await api?.cleanup(raw, finish: true, before: before)) ?? raw).ifEmpty(raw)
    }

    /// Send while the box's text is still being written down: takes its jobs (their text no longer comes into the box).
    func take(_ box: String) -> [Job] {
        var out: [Job] = []
        for i in jobs.indices where jobs[i].box == box && !jobs[i].taken {
            jobs[i].taken = true
            out.append(jobs[i])
        }
        return out
    }

    /// × on "Transcribing…": the box's texts still being written down are dropped.
    func drop(_ box: String) {
        for i in jobs.indices where jobs[i].box == box && !jobs[i].taken {
            jobs[i].taken = true
            try? FileManager.default.removeItem(at: jobs[i].file)
        }
    }

    func error(_ box: String) -> String? { errors[box] }
    /// × on the error: the box's failed recordings are deleted too.
    func clearError(_ box: String) {
        errors[box] = nil
        for f in failed.removeValue(forKey: box) ?? [] { try? FileManager.default.removeItem(at: f.file) }
    }

    /// A screen that shows the box: it gets each text that is ready while it is open.
    func show(_ box: String, put: @escaping @MainActor (String) -> Void) { shown[box] = put }
    func hide(_ box: String) { shown[box] = nil }
}

private extension String {
    func ifEmpty(_ other: String) -> String { isEmpty ? other : self }
}

/// Above the box while its dictated text is being written down: "Transcribing…", what Send does, × to drop it; or
/// why it failed.
struct DictationJobStatus: View {
    let box: String
    @ObservedObject private var jobs = DictationJobs.shared

    init(box: String) { self.box = box }

    var body: some View {
        if jobs.working(box) {
            HStack(spacing: 8) {
                Image(systemName: "waveform").font(.footnote.weight(.semibold)).foregroundStyle(Palette.live)
                    .symbolEffect(.variableColor.iterative, isActive: true)
                Text(tr("Transcribing…")).font(.footnote.weight(.medium)).foregroundStyle(Palette.live).shimmer()
                // The key keeps its arrow (shared with the web); the arrow shows as the send button's symbol.
                let sends = tr("↑ sends it when ready")
                (Text(Image(systemName: "arrow.up")) + Text(" " + (sends.hasPrefix("↑ ") ? String(sends.dropFirst(2)) : sends)))
                    .font(.footnote).foregroundStyle(Palette.inkFaint).lineLimit(1)
                Spacer(minLength: 4)
                Button { withAnimation { jobs.drop(box) } } label: { Image(systemName: "xmark") }
                .buttonStyle(IconButtonStyle(tint: Palette.inkFaint))
                .accessibilityLabel(tr("Drop the dictated text"))
            }
            .padding(.horizontal, 8)
            .transition(.opacity)
        } else if let e = jobs.error(box) {
            HStack(spacing: 6) {
                Label(tr("Not transcribed: {error}", ["error": e]), systemImage: "exclamationmark.circle").font(.footnote).foregroundStyle(Palette.danger).lineLimit(2)
                Spacer(minLength: 4)
                if jobs.canRetry(box) {
                    Button(tr("Try again")) { jobs.retry(box) }.font(.footnote.weight(.semibold)).buttonStyle(.borderless)
                }
                Button { jobs.clearError(box) } label: { Image(systemName: "xmark") }
                .buttonStyle(IconButtonStyle(tint: Palette.inkFaint))
                .accessibilityLabel(tr("Close"))
            }
            .padding(.horizontal, 8)
        }
    }
}
