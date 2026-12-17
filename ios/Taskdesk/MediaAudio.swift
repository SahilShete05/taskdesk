import AVFoundation

/// The app's one audio session, shared by everything that plays or records: videos (card tiles, the full-screen
/// viewer, a page's <video> in the preview), voice notes and dictation. Without a category the session is
/// `.soloAmbient`, which the silent switch mutes: a video played without sound on a phone set to silent (#1271).
///
/// Each user holds a claim while it plays. The first claim sets `.playback` (plays with the silent switch on, like
/// Photos or YouTube) and activates the session; later claims leave it alone, so a video that starts during a voice
/// note does not cut it off or switch its mode halfway. While dictation records it owns the session (`.playAndRecord`,
/// which also plays on silent): a video then changes nothing. The last claim to end deactivates with
/// `.notifyOthersOnDeactivation`, so music from another app comes back.
@MainActor
final class MediaAudio {
    static let shared = MediaAudio()

    enum Owner: Hashable {
        case video(UUID)
        case voiceNote
        case speech
        case dictation
    }

    /// What to do to the session after a claim begins or ends.
    enum Step: Equatable {
        case playback(AVAudioSession.Mode)
        case activate
        case deactivate
    }

    /// The rules, without the session (tested in MediaAudioTests).
    struct Claims {
        private(set) var owners: Set<Owner> = []

        mutating func begin(_ o: Owner) -> [Step] {
            guard !owners.contains(o) else { return [] }
            let before = owners
            owners.insert(o)
            switch o {
            case .dictation:
                return [] // Dictation sets .playAndRecord and activates the session itself
            case .video, .voiceNote, .speech:
                if before.contains(.dictation) { return [] } // recording: leave its session as it is
                if !before.isEmpty { return [] } // already .playback and active for another video, voice note or speech
                if case .video = o { return [.playback(.moviePlayback), .activate] }
                return [.playback(.spokenAudio), .activate]
            }
        }

        mutating func end(_ o: Owner) -> [Step] {
            guard owners.remove(o) != nil else { return [] }
            return owners.isEmpty ? [.deactivate] : []
        }
    }

    private var claims = Claims()
    /// Session calls can block for a moment; they run off the main thread, one after the other in order.
    private let queue = DispatchQueue(label: "dev.taskdesk.media-audio", qos: .userInitiated)

    func begin(_ o: Owner) { apply(claims.begin(o)) }
    func end(_ o: Owner) { apply(claims.end(o)) }

    private func apply(_ steps: [Step]) {
        guard !steps.isEmpty else { return }
        queue.async {
            let session = AVAudioSession.sharedInstance()
            for s in steps {
                switch s {
                case .playback(let mode): try? session.setCategory(.playback, mode: mode)
                case .activate: try? session.setActive(true)
                case .deactivate: try? session.setActive(false, options: .notifyOthersOnDeactivation)
                }
            }
        }
    }
}

/// Holds the session for one AVPlayer while it plays (or waits to play) with sound; lets go when it pauses, ends,
/// is muted, or this object goes away with its view.
@MainActor
final class VideoSound {
    /// A claim of its own (not the object's address, which a new player may get once this one is gone).
    private let owner = MediaAudio.Owner.video(UUID())
    private var watches: [NSKeyValueObservation] = []
    private var on = false

    init(_ player: AVPlayer) {
        let changed: (AVPlayer) -> Void = { [weak self] p in
            let playing = p.timeControlStatus != .paused && !p.isMuted && p.volume > 0
            DispatchQueue.main.async { MainActor.assumeIsolated { self?.set(playing) } }
        }
        watches = [
            player.observe(\.timeControlStatus, options: [.initial, .new]) { p, _ in changed(p) },
            player.observe(\.isMuted, options: [.new]) { p, _ in changed(p) },
        ]
    }

    /// For a player that is not an AVPlayer (the preview's web view): the page says when it plays.
    init() {}

    func set(_ playing: Bool) {
        guard playing != on else { return }
        on = playing
        let o = owner
        if playing { MediaAudio.shared.begin(o) } else { MediaAudio.shared.end(o) }
    }

    deinit {
        let o = owner
        if on { Task { @MainActor in MediaAudio.shared.end(o) } }
    }
}
