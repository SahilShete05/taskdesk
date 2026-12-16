import Combine
import SwiftUI

/// The app's one owner of voice recordings. Each box (a task's reply box, or New task: `DictationJobs.newTask`) has its
/// recording state here, not in its screen: a card that opens, a turn that ends, the chat moving beside a preview,
/// going back to the list or closing New task never ends a recording. Only the person ends it (× in the recording bar,
/// ✓, Send, or the same in the RecordingPill). The screens are only views on it.
/// The mic is one: while one box records, the others cannot start.
@MainActor
final class VoiceRecorder: ObservableObject {
    static let shared = VoiceRecorder()

    /// One box's recording: what the composer shows (VoiceNote) and the audio itself (Dictation).
    final class Box {
        let voice: VoiceNote
        let dictation: Dictation
        init(voice: VoiceNote, dictation: Dictation) {
            self.voice = voice
            self.dictation = dictation
        }
    }

    /// The box that records now (nil: none).
    @Published private(set) var recording: String?
    /// How many screens show each box's composer now.
    @Published private(set) var onScreen: [String: Int] = [:]

    private var boxes: [String: Box] = [:]
    private var subs: [String: AnyCancellable] = [:]

    init() {}

    /// The box's recording state, made once and kept for the app's life (a few small objects per opened task), so a
    /// screen made again finds the recording it left.
    func box(_ id: String) -> Box {
        if let b = boxes[id] { return b }
        let b = Box(voice: VoiceNote(box: id), dictation: Dictation())
        boxes[id] = b
        // @Published sends before it changes: the new phase comes in the closure.
        subs[id] = b.voice.$phase.sink { [weak self] p in self?.phaseChanged(id, p) }
        return b
    }

    /// The recording that runs while no screen shows its box: the RecordingPill shows it.
    var away: String? { Rules.away(recording: recording, onScreen: onScreen) }

    func mayStart(_ id: String) -> Bool { Rules.mayStart(id, recording: recording) }

    /// A screen shows the box's composer (onAppear) or no longer does (onDisappear). Never ends a recording.
    func show(_ id: String) { onScreen[id, default: 0] += 1 }
    func hide(_ id: String) {
        let n = (onScreen[id] ?? 0) - 1
        onScreen[id] = n > 0 ? n : nil
    }

    /// × (the person): the recording is deleted.
    func cancel(_ id: String) {
        guard let b = boxes[id] else { return }
        b.dictation.cancel()
        withAnimation { b.voice.reset() }
    }

    /// ✓ (the person): the recording stops and its text comes into the box (DictationJobs). `before`: the box's text
    /// now; `keep`: where the text goes when no screen shows the box then.
    func stopToBox(_ id: String, before: String, api: API?, keep: @escaping @MainActor (String) -> Void) {
        guard let b = boxes[id] else { return }
        withAnimation { b.voice.reset() }
        guard let file = b.dictation.finishRecording() else { return }
        DictationJobs.shared.start(box: id, file: file, heard: b.dictation.lastHeard, before: before, api: api, keep: keep)
    }

    private func phaseChanged(_ id: String, _ p: VoiceNote.Phase) {
        let next = Rules.recording(after: id, phase: p, now: recording)
        if next != recording { recording = next }
    }

    /// The pure rules (VoiceRecorderTests).
    enum Rules {
        /// Which box records after `box` changed to `phase`.
        static func recording(after box: String, phase: VoiceNote.Phase, now: String?) -> String? {
            if phase != .idle { return box }
            return now == box ? nil : now
        }

        /// A box may start when no other box records.
        static func mayStart(_ box: String, recording: String?) -> Bool { recording == nil || recording == box }

        /// The recording no screen shows (the pill's), else nil.
        static func away(recording: String?, onScreen: [String: Int]) -> String? {
            guard let r = recording, (onScreen[r] ?? 0) <= 0 else { return nil }
            return r
        }
    }
}

/// A recording that runs while its box is not on screen (the person went back to the list, to another task, or closed
/// New task): a small pill on every page, so it is never forgotten and never lost. A tap opens its box; × deletes it;
/// ✓ stops it and its text goes into that box, as the recording bar's ✓ does.
struct RecordingPill: View {
    @ObservedObject var recorder: VoiceRecorder
    let title: @MainActor (String) -> String
    let open: @MainActor (String) -> Void
    let done: @MainActor (String) -> Void

    var body: some View {
        if let id = recorder.away {
            RecordingPillRow(voice: recorder.box(id).voice, title: title(id),
                             open: { open(id) }, delete: { Haptics.warning(); recorder.cancel(id) }, done: { Haptics.light(); done(id) })
        }
    }
}

private struct RecordingPillRow: View {
    @ObservedObject var voice: VoiceNote
    let title: String
    let open: () -> Void
    let delete: () -> Void
    let done: () -> Void

    var body: some View {
        HStack(spacing: 8) {
            Button(action: delete) {
                Image(systemName: "xmark").iconSize(.regular, weight: .semibold).foregroundStyle(Palette.inkMuted)
                    .frame(width: 34, height: 34)
            }
            .accessibilityLabel(tr("Delete recording"))
            Button(action: open) {
                HStack(spacing: 8) {
                    RecordClock(started: voice.started)
                    Text(title).font(.subheadline).foregroundStyle(Palette.inkMuted).lineLimit(1)
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .accessibilityLabel(tr("Recording for {title}", ["title": title]))
            .accessibilityHint(tr("Opens where it records"))
            Button(action: done) {
                Image(systemName: "checkmark").iconSize(.regular, weight: .bold).foregroundStyle(Palette.onInk)
                    .frame(width: 34, height: 34)
                    .background(Palette.ink, in: Circle())
            }
            .accessibilityLabel(tr("Done"))
            .accessibilityHint(tr("Stops the recording; the text comes into the box to edit"))
        }
        .buttonStyle(.plain)
        .padding(.leading, 2).padding(.trailing, 4).padding(.vertical, 4)
        .background(.regularMaterial, in: Capsule())
        .overlay(Capsule().strokeBorder(Palette.line, lineWidth: 1))
        .shadow(color: .black.opacity(0.12), radius: 8, y: 3)
    }
}
