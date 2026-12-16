import AVFoundation
import SwiftUI

/// Voice replies: with an empty reply box the send button is a mic.
/// - Tap the mic: it records (bin, time and waveform in place of the box).
/// - Where the box can send a voice message (reply box, New task): the mic becomes Send (↑). Send sends the recording at
///   once, as in WhatsApp; Taskdesk transcribes it afterwards and the chat shows the text (VoiceOutbox). The small
///   I-beam in the bar ("Edit as text") turns the speech into text in the box instead, to read and edit first.
/// - Elsewhere (Questions) the mic becomes ■: the speech becomes text (Dictation) in the box, sent with the send button.
/// - The bin drops the recording.
/// What changes many times a second while recording: the finger's offset and the waveform. Kept apart from VoiceNote
/// so that only the mic and the recording bar redraw at that rate, never the chat or the rest of the composer.
@MainActor
final class VoiceLive: ObservableObject {
    /// The finger's offset while holding (x < 0: towards cancel, y < 0: towards the lock).
    @Published var drag: CGSize = .zero
    /// The last levels for the waveform, 0…1, newest last.
    @Published private(set) var levels: [CGFloat] = []

    var cancelProgress: CGFloat { min(1, max(0, -drag.width / -VoiceNote.cancelAt)) }
    var lockProgress: CGFloat { min(1, max(0, -drag.height / -VoiceNote.lockAt)) }

    func push(_ level: Float) {
        levels.append(CGFloat(min(1, max(0.04, level))))
        if levels.count > 120 { levels.removeFirst(levels.count - 120) }
    }

    func clear() {
        if drag != .zero { drag = .zero }
        if !levels.isEmpty { levels = [] }
    }
}

@MainActor
final class VoiceNote: ObservableObject {
    enum Phase: Equatable { case idle, holding, locked }

    /// Only what changes rarely is published here (phase, start time, hint).
    @Published var phase: Phase = .idle
    @Published var started = Date()
    @Published var hint = false
    let live = VoiceLive()
    /// The box it records for: a task id, or `DictationJobs.newTask` (VoiceRecorder holds one per box).
    let box: String

    init(box: String = "") { self.box = box }

    static let cancelAt: CGFloat = -110
    static let lockAt: CGFloat = -70

    var drag: CGSize {
        get { live.drag }
        set { live.drag = newValue }
    }
    var cancelProgress: CGFloat { live.cancelProgress }
    var lockProgress: CGFloat { live.lockProgress }
    func push(_ level: Float) { live.push(level) }

    func begin() {
        live.clear()
        started = Date()
        phase = .holding
    }

    func reset() {
        phase = .idle
        live.clear()
    }

    func showHint(for seconds: Double = 2) {
        hint = true
        Task { try? await Task.sleep(for: .seconds(seconds)); hint = false }
    }
}

/// The mic in place of the send button: tap to start recording. Without `send`, the second tap (a red ■) stops, and
/// the text goes into the box to read and edit first (DictationJobs); with it, the second tap (now ↑) sends at once.
struct VoiceMicButton: View {
    @ObservedObject var voice: VoiceNote
    @ObservedObject var dictation: Dictation
    /// Before the recording starts: closes the keyboard, remembers the text already in the box.
    let prepare: () -> Void
    /// The second tap where voice messages go out at once: stop and send the recording, no waiting for its text.
    var send: (() -> Void)? = nil
    /// The second tap without `send`: stop, transcribe and put the text into the box.
    let stop: () -> Void

    private var recording: Bool { voice.phase != .idle }

    var body: some View {
        Button {
            if recording {
                Haptics.light()
                if let send { send() } else { stop() }
            } else {
                guard !dictation.busy else { return }
                // The mic is one: while another box records (its pill shows), this one waits.
                guard VoiceRecorder.shared.mayStart(voice.box) else { Haptics.warning(); return }
                Haptics.medium()
                prepare()
                withAnimation(.spring(response: 0.22, dampingFraction: 0.7)) { voice.begin(); voice.phase = .locked }
                Task { await dictation.start(); if case .failed = dictation.state { voice.reset() } }
            }
        } label: {
            ZStack {
                if recording, send != nil {
                    // The same ↑ as the reply box's send button: the recording goes as it is.
                    Image(systemName: "arrow.up")
                        .font(.system(size: 18, weight: .bold))
                        .frame(width: Composer.knob, height: Composer.knob)
                        .background(Palette.ink, in: Circle())
                        .foregroundStyle(Palette.onInk)
                        .transition(.scale(scale: 0.6).combined(with: .opacity))
                } else if recording {
                    Circle().fill(Palette.danger.opacity(0.14)).frame(width: Composer.knob, height: Composer.knob)
                    Image(systemName: "stop.fill").font(.system(size: 13, weight: .bold)).foregroundStyle(Palette.danger)
                        .frame(width: Composer.knob - 4, height: Composer.knob - 4)
                        .overlay(Circle().strokeBorder(Palette.danger, lineWidth: 2))
                } else {
                    MicKnob(holding: false, live: voice.live, meter: dictation.meter)
                }
            }
            .frame(width: Composer.knob, height: Composer.knob)
            .contentShape(Rectangle().inset(by: -8))
        }
        .buttonStyle(.plain)
        .onAppear { Haptics.prepare(.medium); Dictation.prewarm() } // ready, so the first tap clicks at once
        .accessibilityLabel(recording ? (send != nil ? tr("Send voice message") : tr("Stop recording")) : tr("Record a voice reply"))
    }
}

/// The mic itself: grows green under the finger, follows it, breathes with the voice, and carries the lock pill.
/// Observes only the fast-changing objects, so a level or a finger move redraws this view alone.
private struct MicKnob: View {
    let holding: Bool
    @ObservedObject var live: VoiceLive
    @ObservedObject var meter: LevelMeter

    var body: some View {
        ZStack {
            Circle()
                .fill(holding ? Palette.live : Palette.ink)
                .frame(width: Composer.knob, height: Composer.knob)
                .scaleEffect(holding ? 1.55 + CGFloat(meter.value) * 0.2 : 1)
                .animation(.easeOut(duration: 0.08), value: meter.value)
            Image(systemName: "mic.fill")
                .font(.system(size: holding ? 22 : 18, weight: .semibold))
                .foregroundStyle(Palette.onInk)
        }
        .offset(x: holding ? max(live.drag.width, VoiceNote.cancelAt) * 0.9 - 6 : 0,
                y: holding ? min(0, max(live.drag.height, VoiceNote.lockAt)) * 0.6 : 0)
        .overlay(alignment: .bottom) {
            if holding {
                // The lock waits above the finger; while the finger slides up, the pill shrinks towards it.
                LockPill(progress: live.lockProgress)
                    .offset(y: -64 + min(0, max(live.drag.height, VoiceNote.lockAt)) * 0.6 * 0.4)
                    .transition(.asymmetric(insertion: .move(edge: .bottom).combined(with: .opacity).combined(with: .scale(scale: 0.6, anchor: .bottom)),
                                            removal: .opacity.combined(with: .scale(scale: 0.8))))
            }
        }
        .animation(.spring(response: 0.22, dampingFraction: 0.7), value: holding)
        .animation(.interactiveSpring(response: 0.15, dampingFraction: 0.86), value: live.drag)
    }
}

/// The lock above the mic while holding, as in WhatsApp: a pill with an open lock and an arrow that bobs up. As the
/// finger slides up the pill gets shorter, the shackle closes and the lock fills green; at the top it snaps shut.
private struct LockPill: View {
    let progress: CGFloat
    @State private var bob = false

    var body: some View {
        let done = progress > 0.97
        VStack(spacing: 5) {
            Image(systemName: done ? "lock.fill" : "lock.open.fill")
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(done ? Palette.live : Palette.inkMuted)
                .contentTransition(.symbolEffect(.replace))
                .scaleEffect(1 + progress * 0.18)
                .rotationEffect(.degrees(Double(1 - progress) * -8))
            Image(systemName: "chevron.up")
                .font(.system(size: 11, weight: .bold))
                .foregroundStyle(Palette.inkFaint)
                .offset(y: bob ? -4 : 2)
                .opacity(Double(1 - progress))
        }
        .frame(width: 38, height: 78 - progress * 26)
        .background(.regularMaterial, in: Capsule())
        .overlay(Capsule().strokeBorder(done ? Palette.live.opacity(0.6) : Palette.line, lineWidth: 1))
        .shadow(color: .black.opacity(0.12), radius: 8, y: 3)
        .onAppear { withAnimation(.easeInOut(duration: 0.55).repeatForever(autoreverses: true)) { bob = true } }
        .animation(.spring(response: 0.22, dampingFraction: 0.7), value: done)
    }
}

/// Takes the place of the paperclip and the text box while recording.
struct VoiceRecordingBar: View {
    @ObservedObject var voice: VoiceNote
    @ObservedObject var dictation: Dictation
    /// ✓ at the pill's end: stop; the speech is transcribed and cleaned up and comes into the box to edit.
    var done: (() -> Void)? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if voice.phase == .locked {
                locked.transition(.asymmetric(insertion: .move(edge: .bottom).combined(with: .opacity), removal: .opacity))
            } else { holding }
        }
        .onReceive(dictation.meter.$value) { l in if dictation.state == .recording { voice.push(l) } }
    }

    /// While the finger is down: blinking dot and time on the left, "‹ Slide to cancel" moving with the finger.
    private var holding: some View {
        HStack(spacing: 10) {
            RecordClock(started: voice.started)
            Spacer(minLength: 0)
            SlideToCancel(live: voice.live)
            Spacer(minLength: 40)
        }
        .frame(height: Composer.row)
        .padding(.horizontal, 12)
        .background(Palette.surface, in: Capsule())
        .overlay(Capsule().strokeBorder(Palette.line, lineWidth: 1))
    }

    /// Hands-free, one pill: × deletes the recording, red dot and time, the live waveform, and ✓ (with `done`) puts the
    /// text into the box to edit.
    private var locked: some View {
        HStack(spacing: 8) {
            Button {
                Haptics.warning()
                dictation.cancel()
                withAnimation { voice.reset() }
            } label: {
                Image(systemName: "xmark").font(.system(size: 15, weight: .semibold)).foregroundStyle(Palette.inkMuted)
                    .frame(width: 34, height: 34)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(tr("Delete recording"))
            RecordClock(started: voice.started)
            LiveWaveform(live: voice.live)
            if let done {
                Button {
                    Haptics.light()
                    done()
                } label: {
                    Image(systemName: "checkmark").font(.system(size: 15, weight: .bold)).foregroundStyle(Palette.onInk)
                        .frame(width: Composer.knob - 6, height: Composer.knob - 6)
                        .background(Palette.ink, in: Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(tr("Done"))
                .accessibilityHint(tr("Stops the recording; the text comes into the box to edit"))
            }
        }
        .frame(height: Composer.row)
        .padding(.leading, 2).padding(.trailing, 3)
        .background(Palette.surface, in: Capsule())
        .overlay(Capsule().strokeBorder(Palette.line, lineWidth: 1))
    }
}

/// "‹ Slide to cancel", following the finger and fading towards the end (observes only the finger).
private struct SlideToCancel: View {
    @ObservedObject var live: VoiceLive
    @State private var shimmer = false

    var body: some View {
        HStack(spacing: 4) {
            Image(systemName: "chevron.left").font(.system(size: 12, weight: .bold))
                .offset(x: shimmer ? -3 : 1)
            Text(tr("Slide to cancel")).font(.subheadline)
        }
        .foregroundStyle(Palette.inkFaint)
        .opacity(Double(1) - Double(live.cancelProgress) * 0.8) // spelled out: Xcode 16.4 finds the plain form ambiguous
        .offset(x: live.drag.width * 0.5)
        .onAppear { withAnimation(.easeInOut(duration: 0.6).repeatForever(autoreverses: true)) { shimmer = true } }
    }
}

private struct LiveWaveform: View {
    @ObservedObject var live: VoiceLive
    var body: some View { Waveform(levels: live.levels) }
}

/// Red dot that blinks once a second and the time since the start, as m:ss.
struct RecordClock: View {
    let started: Date

    var body: some View {
        TimelineView(.periodic(from: started, by: 0.5)) { ctx in
            let s = max(0, Int(ctx.date.timeIntervalSince(started)))
            let on = Int(ctx.date.timeIntervalSince(started) * 2) % 2 == 0
            HStack(spacing: 6) {
                Dot(tone: .bad).opacity(on ? 1 : 0.25)
                Text(String(format: "%d:%02d", s / 60, s % 60)).font(.subheadline.monospacedDigit()).foregroundStyle(Palette.ink)
            }
        }
    }
}

/// The newest levels as bars, right-aligned, like the recording view of a voice message.
private struct Waveform: View {
    let levels: [CGFloat]

    var body: some View {
        GeometryReader { geo in
            let n = max(8, Int(geo.size.width / 4))
            let shown = Array(levels.suffix(n))
            HStack(alignment: .center, spacing: 2) {
                Spacer(minLength: 0)
                ForEach(Array(shown.enumerated()), id: \.offset) { _, l in
                    Capsule().fill(Palette.inkMuted).frame(width: 2, height: max(3, l * geo.size.height))
                }
            }
            .frame(width: geo.size.width, height: geo.size.height)
        }
        .frame(height: 22)
        .animation(.linear(duration: 0.08), value: levels.count)
    }
}

/// Redraws its content when the voice phase or the dictation state change, and only then: not on the mic level, the
/// finger's moves or the live text, which their own small views draw.
struct VoiceObserving<Content: View>: View {
    @ObservedObject var voice: VoiceNote
    let dictation: Dictation
    @ViewBuilder var content: () -> Content
    @State private var state: Dictation.State = .idle
    @State private var live = ""

    var body: some View {
        let _ = (state, live)
        content()
            .onReceive(dictation.$state.removeDuplicates()) { state = $0 }
            .onReceive(dictation.$live.removeDuplicates()) { live = $0 }
    }
}

/// The reply row (reply box, Questions, New task): field, recording bar and every button share one row height,
/// and each 44 pt round button sits centered in it, so the field's one line and the buttons line up exactly.
enum Composer {
    static let row: CGFloat = 48
    /// The round mic and send buttons: 44 pt, the touch size iOS asks for.
    static let knob: CGFloat = 44
}

extension View {
    /// A round composer button in a slot of the row's height (centered, the same for attach, mic and send).
    func composerSlot() -> some View { frame(height: Composer.row) }
}

// MARK: - The voice bubble in the chat

/// A voice message in the chat (a person's message with `voice`): a header that says it came from audio (waveform,
/// "Voice message", its length), then the text. While Taskdesk transcribes it, a shimmering "Transcribing…" line; the
/// chat reloads on every change, so the bubble turns into the text by itself.
struct VoiceBubble: View {
    let voice: ChatEvent.VoiceInfo
    /// The message's text without its attachments: the typed part, and once done also the transcript.
    let text: String
    let fill: Color
    /// Cancel or Transcribe again was tapped and its call runs: the button is off.
    var busy = false
    /// Cancel while it transcribes (POST voice-cancel) and Transcribe again once it failed, was cancelled or heard
    /// nothing (POST voice-retry); `look` says which one shows (#1254, as on the web).
    var cancel: (() -> Void)? = nil
    var retry: (() -> Void)? = nil
    // The player's play/pause state only: its time (10 times a second while one plays) is observed by the playing
    // bubble's clock and bar alone (VoicePlayer.progress), so the other bubbles do not redraw. The store is not observed
    // either (its api only, on a tap).
    @ObservedObject private var player = VoicePlayer.shared

    /// Sent and on Taskdesk: it can be played (a message still on its way has no id yet).
    private var playable: Bool { !voice.id.isEmpty }
    private var mine: Bool { player.current == voice.id }

    private var pending: Bool { voice.state == "pending" }

    /// The bubble's line and its button, the same rule as web/voice.ts `voiceBubble` and Android's `VoiceRules`
    /// (web/voicebubble.cases.json, `VoiceBubbleTests`). A message still on its way (no id yet) has no button.
    enum Note: String { case transcribing, empty, cancelled, stopped, failed, text }
    enum Action: String { case cancel, retry }
    static func look(_ v: ChatEvent.VoiceInfo) -> (note: Note, action: Action?) {
        let note: Note
        switch v.state {
        case "pending": note = .transcribing
        case "empty": note = .empty
        case "failed": note = v.error == "Cancelled" ? .cancelled : v.error == "Stopped" ? .stopped : .failed
        default: note = .text
        }
        let onService = !v.id.isEmpty && v.id != "local"
        let action: Action? = !onService ? nil : note == .transcribing ? .cancel : note == .text ? nil : .retry
        return (note, action)
    }

    var body: some View {
        let look = Self.look(voice)
        VStack(alignment: .leading, spacing: 6) {
            // Dictated text sent before it was ready: looks like a voice message while it is written down, then it is a
            // plain message.
            if voice.asText != true || pending { header }
            switch look.note {
            case .transcribing:
                if !text.isEmpty { words(text) }
                VoiceTranscribing()
            case .empty:
                if !text.isEmpty { words(text) }
                note(tr("Nothing heard"), icon: "speaker.slash")
            case .cancelled:
                if !text.isEmpty { words(text) }
                note(tr("Cancelled · the agent has the audio"), icon: "xmark.circle")
            case .stopped:
                if !text.isEmpty { words(text) }
                note(tr("Stopped · not sent to the agent"), icon: "stop.circle")
            case .failed:
                if !text.isEmpty { words(text) }
                note(voice.asText == true ? tr("Could not transcribe") : tr("Could not transcribe. The agent got the recording."), icon: "exclamationmark.circle")
            case .text:
                words(text.isEmpty ? voice.text ?? "" : text)
            }
            if let action = look.action, let run = action == .cancel ? cancel : retry {
                Button(action: run) {
                    CapsuleLabel(action == .cancel ? tr("Cancel") : tr("Transcribe again"), small: true, icon: action == .cancel ? "xmark" : "arrow.clockwise")
                }
                .buttonStyle(.plain)
                .disabled(busy)
                .opacity(busy ? 0.5 : 1)
                .accessibilityHint(action == .cancel ? tr("Stops transcribing; the agent gets the recording and the chat goes on") : tr("Transcribes the recording again; the agent gets the text"))
            }
        }
        .padding(.horizontal, 14).padding(.top, 8).padding(.bottom, 10)
        .frame(minWidth: voice.asText == true && !pending ? 0 : 172, alignment: .leading)
        .background(fill, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .animation(.easeOut(duration: 0.25), value: voice.state)
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                if playable {
                    Button {
                        Haptics.light()
                        player.toggle(voice.id, api: Store.live?.api)
                    } label: {
                        Group {
                            if mine && player.loading {
                                ShimmerMark(size: 10)
                            } else {
                                Image(systemName: mine && player.playing ? "pause.fill" : "play.fill")
                                    .font(.system(size: 11, weight: .bold))
                                    .foregroundStyle(Palette.onInk)
                                    .contentTransition(.symbolEffect(.replace))
                            }
                        }
                        .frame(width: 26, height: 26)
                        .background(Palette.info, in: Circle())
                        .contentShape(Circle().inset(by: -8))
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(mine && player.playing ? tr("Pause the voice message") : tr("Play the voice message, {time}", ["time": Self.clock(voice.seconds)]))
                } else {
                    Image(systemName: "waveform")
                        .font(.system(size: 10, weight: .bold))
                        .foregroundStyle(Palette.info)
                        .symbolEffect(.variableColor.iterative, isActive: pending)
                        .frame(width: 20, height: 20)
                        .background(Palette.info.opacity(0.14), in: Circle())
                }
                Text(tr("Voice message")).font(.caption.weight(.semibold)).foregroundStyle(Palette.info)
                Spacer(minLength: 10)
                if voice.seconds > 0 {
                    if mine {
                        VoiceClock(progress: player.progress, playing: player.playing, seconds: voice.seconds)
                    } else {
                        Text(Self.clock(voice.seconds, min: 1)).font(.caption.monospacedDigit()).foregroundStyle(Palette.inkFaint)
                    }
                }
            }
            // While it plays: how far, as a thin bar under the head.
            if mine { VoiceProgressBar(progress: player.progress, playing: player.playing, duration: player.duration) }
            if mine, let e = player.error { Text(e).font(.caption2).foregroundStyle(Palette.danger) }
        }
        .animation(.easeOut(duration: 0.2), value: mine && player.playing)
    }

    private func words(_ s: String) -> some View {
        Text(Markdown.inline(s)).textSelection(.enabled).foregroundStyle(Palette.ink)
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func note(_ s: String, icon: String) -> some View {
        Label(s, systemImage: icon).font(.footnote).foregroundStyle(Palette.inkFaint)
    }

    /// m:ss, at least `min` seconds (0:01 for a length).
    static func clock(_ seconds: Double, min lowest: Int = 1) -> String {
        let s = max(lowest, Int(seconds.rounded(.down)))
        return String(format: "%d:%02d", s / 60, s % 60)
    }

    #if DEBUG
    /// `-demoVoiceBubbles 1` (TaskDetailView): one bubble per state.
    static var demoEvents: [ChatEvent] {
        let now = Date().timeIntervalSince1970 * 1000
        func e(_ n: Int, _ text: String, _ v: ChatEvent.VoiceInfo) -> ChatEvent {
            ChatEvent(id: "demo-voice-\(n)", at: now + Double(n), kind: "user", text: text, by: "person", mode: "continue", voice: v)
        }
        let said = "Please move the staging database to the new region first, then run the migration and tell me when it is done."
        return [
            e(1, "Please also check the logs.\n\n" + said, .init(id: "v1", seconds: 14, state: "done", text: said)),
            e(2, "", .init(id: "v2", seconds: 3, state: "empty")),
            e(3, "", .init(id: "v3", seconds: 41, state: "failed", error: "timeout")),
            e(4, "About the invoice:", .init(id: "v4", seconds: 9, state: "pending")),
            e(5, "", .init(id: "v5", seconds: 72, state: "pending")),
            e(6, "", .init(id: "v6", seconds: 12, state: "failed", error: "Cancelled")),  // i18n-ignore: the server's error code
        ]
    }
    #endif
}

/// Plays one voice message at a time (like WhatsApp): loads the recording from Taskdesk once, then plays it from
/// memory. Another bubble's play stops the one before.
@MainActor
final class VoicePlayer: NSObject, ObservableObject, AVAudioPlayerDelegate {
    static let shared = VoicePlayer()
    @Published private(set) var current: String?
    @Published private(set) var playing = false
    @Published private(set) var loading = false
    /// How far the voice message plays, in its own object: it changes 10 times a second, and only the playing bubble's
    /// clock and bar observe it (all bubbles observe the player).
    let progress = VoiceProgress()
    private(set) var time: Double {
        get { progress.time }
        set { if progress.time != newValue { progress.time = newValue } }
    }
    @Published private(set) var duration: Double = 1
    @Published private(set) var error: String?

    private var player: AVAudioPlayer?
    private var cache: [String: Data] = [:]
    private var ticker: Timer?

    func toggle(_ id: String, api: API?) {
        if current == id, let p = player {
            if p.isPlaying { p.pause(); playing = false; stopTicker(); MediaAudio.shared.end(.voiceNote) } else { start(p) }
            return
        }
        stop()
        current = id
        error = nil
        if let data = cache[id] { play(data); return }
        guard let api else { error = tr("Not connected."); return }
        loading = true
        Task {
            do {
                let data = try await api.voiceAudio(id)
                cache[id] = data
                guard current == id else { return }
                loading = false
                play(data)
            } catch {
                guard current == id else { return }
                loading = false
                self.error = tr("Could not load the recording.")
            }
        }
    }

    private func play(_ data: Data) {
        do {
            let p = try AVAudioPlayer(data: data)
            p.delegate = self
            player = p
            duration = max(0.1, p.duration)
            time = 0
            start(p)
        } catch {
            self.error = tr("Could not play the recording.")
        }
    }

    private func start(_ p: AVAudioPlayer) {
        // Plays through the speaker also with the silent switch on, as voice messages do. The shared session: a video
        // that plays at the same time keeps it, and neither ends the other's sound (MediaAudio).
        MediaAudio.shared.begin(.voiceNote)
        p.play()
        playing = true
        stopTicker()
        ticker = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self, let p = self.player else { return }
                self.time = p.currentTime
            }
        }
    }

    func stop() {
        player?.stop()
        MediaAudio.shared.end(.voiceNote)
        player = nil
        playing = false
        loading = false
        time = 0
        stopTicker()
        current = nil
    }

    private func stopTicker() {
        ticker?.invalidate()
        ticker = nil
    }

    nonisolated func audioPlayerDidFinishPlaying(_ p: AVAudioPlayer, successfully flag: Bool) {
        Task { @MainActor in
            self.playing = false
            self.time = 0
            self.stopTicker()
            MediaAudio.shared.end(.voiceNote)
        }
    }
}

/// The playing voice message's time (VoicePlayer.progress).
@MainActor
final class VoiceProgress: ObservableObject {
    @Published fileprivate(set) var time: Double = 0
}

/// The playing bubble's clock: its time while it plays (or paused part way), else its length.
private struct VoiceClock: View {
    @ObservedObject var progress: VoiceProgress
    let playing: Bool
    let seconds: Double
    var body: some View {
        Text(VoiceBubble.clock(playing || progress.time > 0 ? progress.time : seconds, min: 0))
            .font(.caption.monospacedDigit()).foregroundStyle(Palette.inkFaint)
    }
}

/// The playing bubble's thin bar of how far it played.
private struct VoiceProgressBar: View {
    @ObservedObject var progress: VoiceProgress
    let playing: Bool
    let duration: Double
    var body: some View {
        if playing || progress.time > 0 {
            GeometryReader { g in
                Capsule().fill(Palette.info.opacity(0.18))
                    .overlay(alignment: .leading) {
                        Capsule().fill(Palette.info).frame(width: g.size.width * min(1, progress.time / max(0.1, duration)))
                    }
            }
            .frame(height: 3)
            .transition(.opacity)
        }
    }
}

/// "Transcribing…" with a light that sweeps across it, while Taskdesk makes the text.
private struct VoiceTranscribing: View {
    var body: some View {
        ShimmerText(tr("Transcribing…"), font: .callout)
            .accessibilityLabel(tr("Transcribing"))
    }
}

/// Under a voice message that could not be sent: why, Retry and Delete. Its recording stays on the phone until then.
struct VoiceNotSent: View {
    let message: String
    let retry: (() -> Void)?
    let discard: (() -> Void)?

    var body: some View {
        VStack(alignment: .trailing, spacing: 4) {
            Label(tr("Not sent"), systemImage: "exclamationmark.circle").font(.caption.weight(.semibold)).foregroundStyle(Palette.danger)
            Text(message).font(.caption2).foregroundStyle(Palette.inkFaint).lineLimit(2).multilineTextAlignment(.trailing)
            HStack(spacing: 6) {
                if let discard {
                    Button(tr("Delete"), action: discard)
                        .font(.caption).foregroundStyle(Palette.inkMuted)
                        .padding(.horizontal, 8).padding(.vertical, 5)
                        .accessibilityHint(tr("Deletes the recording"))
                }
                if let retry {
                    Button(action: retry) { CapsuleLabel(tr("Retry"), small: true, icon: "arrow.clockwise") }
                        .accessibilityHint(tr("Sends the voice message again"))
                }
            }
            .buttonStyle(.plain)
        }
    }
}
