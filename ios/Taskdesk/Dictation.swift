import AVFoundation
import NaturalLanguage
import Speech
import SwiftUI
import os

private let log = Logger(subsystem: "dev.taskdesk.mobile", category: "dictation")

/// Dictation like on the Mac, with live text while you speak.
/// - While recording: the iPhone's own speech recognizer shows the text live (SpeechAnalyzer on iOS 26 when the app is
///   built with the iOS 26 SDK, else SFSpeechRecognizer, on the device when it can).
/// - On stop: Taskdesk makes the final text (POST /api/dictate: OpenAI on a server, whisper.cpp on a Mac), or, with
///   Settings › Voice › Speech service › This device (iOS 26), Apple's speech to text on the phone (AppleSpeech.swift).
///   When that fails, the live text is the result. Then Taskdesk's AI clean-up polishes it (POST /api/dictate/cleanup); the raw
///   text wins when the clean-up fails.
@MainActor
final class LevelMeter: ObservableObject {
    @Published var value: Float = 0
}

/// The screen stays on while any dictation records or works on its text: an auto-lock in the middle would cut the
/// recording off. Several boxes can dictate (reply, new task, side questions), so it counts them.
@MainActor
enum KeepAwake {
    private static var holders = Set<ObjectIdentifier>()
    static func set(_ id: ObjectIdentifier, on: Bool) {
        if on { holders.insert(id) } else { holders.remove(id) }
        let awake = !holders.isEmpty
        if UIApplication.shared.isIdleTimerDisabled != awake { UIApplication.shared.isIdleTimerDisabled = awake }
    }
}

@MainActor
final class Dictation: ObservableObject {
    enum State: Equatable { case idle, recording, transcribing, polishing, failed(String) }
    enum Engine: Equatable { case taskdesk, apple, live }

    @Published var state: State = .idle {
        didSet { KeepAwake.set(ObjectIdentifier(self), on: state == .recording || state == .transcribing || state == .polishing) }
    }

    deinit {
        let id = ObjectIdentifier(self)
        Task { @MainActor in KeepAwake.set(id, on: false) }
    }
    /// The mic level, 0…1, about 12 times a second. In its own object: views that only need the state (the chat, the
    /// composer) must not redraw at that rate; only the views that draw the level observe `meter`.
    let meter = LevelMeter()
    var level: Float {
        get { meter.value }
        set { meter.value = newValue }
    }
    /// What you said so far (live recognizer): finalized text plus the current guess.
    @Published private(set) var live = ""
    /// Which engine makes the final text, shown in DictationStatus.
    @Published private(set) var engine: Engine = .taskdesk
    /// Apple's speech model for the language downloads (the first on-device dictation in that language).
    @Published private(set) var downloadingModel = false

    private var capture: AudioCapture?
    private var liveTranscriber: LiveTranscriber?
    private var liveSetup: Task<Void, Never>?
    private let file = FileManager.default.temporaryDirectory.appendingPathComponent("dictation.wav")

    var busy: Bool { state == .transcribing || state == .polishing }
    /// Level reports above speech loudness in this recording. Fewer than 4 (about 0.3 s): nothing was said.
    private var loudTicks = 0
    private var heardSpeech: Bool { loudTicks >= 4 }
    /// Text that was in the box when the recording started; the dictated text goes after it.
    var prefix = ""
    /// The live text of the last recording finishRecording took (Apple's speech to text reads its language from it).
    private(set) var lastHeard = ""
    /// The last dictation's text before the clean-up and how long each part took (Settings › Voice › Test dictation).
    private(set) var lastRaw = ""
    private(set) var lastToTextMs: Double = 0
    private(set) var lastCleanupMs: Double = 0
    private var finishing: Task<String?, Never>?

    /// The box text after dictation: the text from before plus what you said.
    func boxText(_ said: String?) -> String { said.map { LiveSpeech.join(prefix, $0) } ?? prefix }

    /// Sets the audio session's category once, off the main thread, so a later press only has to activate it.
    /// Call when a screen with a mic appears.
    static func prewarm() {
        DispatchQueue.global(qos: .userInitiated).async {
            try? AVAudioSession.sharedInstance().setCategory(.playAndRecord, mode: .spokenAudio, options: [.defaultToSpeaker, .allowBluetooth])
        }
    }

    /// Starts recording. The UI (green mic, haptic) reacts at the touch already; the slow parts (activating the audio
    /// session, starting the engine) run off the main thread so nothing on screen waits for them.
    func start() async {
        let permission = AVAudioApplication.shared.recordPermission
        if permission != .granted {
            guard await AVAudioApplication.requestRecordPermission() else {
                state = .failed(tr("Allow the microphone in Settings › Taskdesk."))
                return
            }
        }
        // Tells the shared session that the recording owns it: a video started meanwhile leaves its category alone.
        MediaAudio.shared.begin(.dictation)
        do {
            let cap = try begin()
            try await Task.detached(priority: .userInitiated) {
                let session = AVAudioSession.sharedInstance()
                if session.category != .playAndRecord {
                    try session.setCategory(.playAndRecord, mode: .spokenAudio, options: [.defaultToSpeaker, .allowBluetooth])
                }
                try session.setActive(true)
                try cap.startMic()
            }.value
        } catch {
            stopCapture()
            MediaAudio.shared.end(.dictation)
            state = .failed(error.localizedDescription)
        }
    }

    /// Opens the WAV file and starts the live recognizer; audio comes from the mic or (debug) a file.
    private func begin() throws -> AudioCapture {
        loudTicks = 0
        let cap = try AudioCapture(url: file) { [weak self] level in
            DispatchQueue.main.async {
                MainActor.assumeIsolated {
                    guard let self, self.state == .recording else { return }
                    self.level = level
                    if level > 0.35 { self.loudTicks += 1 } // a level about every 0.08 s; 0.35 ≈ -32 dBFS
                }
            }
        }
        capture = cap
        live = ""
        engine = .taskdesk
        state = .recording
        // The recognizer may need a moment (or a one-time language download); the capture keeps the audio until then.
        let locale = LiveText.shared.locale
        liveSetup = Task { [weak self] in
            let t = await LiveSpeech.make(locale: locale) { text in
                DispatchQueue.main.async {
                    MainActor.assumeIsolated {
                        guard let self, self.state == .recording || self.state == .transcribing else { return }
                        self.live = text
                        log.debug("live: \(text, privacy: .private)")
                        #if DEBUG
                        if Dictation.demoRunning { Dictation.demoLog("live: \(text)") }
                        #endif
                    }
                }
            }
            guard let t else { return }
            guard let self, !Task.isCancelled, self.capture === cap else { t.cancel(); return }
            self.liveTranscriber = t
            #if DEBUG
            if Dictation.demoRunning { Dictation.demoLog("live recognizer ready: \(type(of: t))") }
            #endif
            cap.attach(t)
        }
        return cap
    }

    /// Stops the recording and returns the (cleaned-up) text, or nil when nothing was said or it failed.
    /// A second call while it works (Send during "Transcribing…") waits for the same result.
    func finish(api: API?) async -> String? {
        if let finishing { return await finishing.value }
        guard state == .recording else { return nil }
        let t = Task { await transcribe(api: api) }
        finishing = t
        let text = await t.value
        finishing = nil
        return text
    }

    /// Send in the recording bar: stops the recording for a voice message, without any transcription here (Taskdesk
    /// makes the text after it was sent). The WAV moves to a file of its own (VoiceOutbox), so a new recording can
    /// start at once while it uploads. nil when nothing was said (only silence or room noise): nothing is sent.
    func finishRecording() -> URL? {
        guard state == .recording, finishing == nil else { return nil }
        liveSetup?.cancel()
        liveSetup = nil
        stopCapture() // closes the WAV file: it is complete now
        liveTranscriber?.cancel()
        liveTranscriber = nil
        MediaAudio.shared.end(.dictation) // deactivates unless a video or voice note still plays
        let said = heardSpeech || !live.trimmingCharacters(in: .whitespaces).isEmpty
        lastHeard = live
        live = ""
        state = .idle
        guard said else { try? FileManager.default.removeItem(at: file); return nil }
        let dest = VoiceOutbox.newFile()
        do {
            try FileManager.default.moveItem(at: file, to: dest)
        } catch {
            state = .failed(tr("The recording could not be saved: {error}", ["error": error.localizedDescription]))
            return nil
        }
        return dest
    }

    private func transcribe(api: API?) async -> String? {
        liveSetup?.cancel()
        liveSetup = nil
        stopCapture()
        MediaAudio.shared.end(.dictation) // deactivates unless a video or voice note still plays
        state = .transcribing
        let started = Date()
        lastRaw = ""
        lastToTextMs = 0
        lastCleanupMs = 0
        var lt = liveTranscriber
        liveTranscriber = nil
        let liveFinal = Task { [lt] in await lt?.finish() ?? "" } // runs while Taskdesk transcribes

        // Nothing said (only silence or room noise): no upload, no error, nothing sent.
        if !heardSpeech && live.trimmingCharacters(in: .whitespaces).isEmpty {
            lt?.cancel()
            state = .idle
            live = ""
            return nil
        }
        var raw = ""
        var lastError: Error?
        // Taskdesk makes the final text: it handles German, English and both mixed in one sentence. The live text when
        // it fails or cannot be reached.
        let onDevice = SpeechToText.onDevice
        if onDevice {
            // This device makes the text (Apple's speech to text): the audio stays on the phone. The live recognizer
            // ends first, so two analyzers never run at once, and its text tells German from English.
            engine = .apple
            let heard = await liveFinal.value
            lt = nil // the live analyzer is finished and released before the next one starts
            do {
                await LiveText.shared.refreshLanguages(api)
                raw = try await AppleSpeech.transcribeAuto(file: file, chosen: LiveText.shared.locale, heard: heard, languages: LiveText.shared.speechLanguages) { [weak self] on in self?.downloadingModel = on }
            } catch {
                lastError = error
                log.error("Apple transcription failed: \(error.localizedDescription, privacy: .public)")
            }
            downloadingModel = false
        } else if let api, let wav = try? Data(contentsOf: file) {
            engine = .taskdesk
            do { raw = try await api.dictate(wav: wav) } catch { lastError = error; log.error("Transcription failed: \(error.localizedDescription, privacy: .public)") }
        }
        let fallback = await liveFinal.value.trimmingCharacters(in: .whitespacesAndNewlines)
        if raw.isEmpty, !fallback.isEmpty, lastError != nil || (api == nil && !onDevice) {
            // Taskdesk could not transcribe, but you saw text: keep it.
            engine = .live
            raw = fallback
            lastError = nil
        }
        guard !raw.isEmpty else {
            // An error only matters when there was speech to lose.
            if let lastError, heardSpeech { state = .failed(lastError.localizedDescription) } else { state = .idle }
            live = ""
            return nil
        }
        live = raw
        lastRaw = raw
        lastToTextMs = Date().timeIntervalSince(started) * 1000
        state = .polishing
        let polishing = Date()
        let text = (try? await api?.cleanup(raw, finish: engine == .apple)) ?? raw
        lastCleanupMs = Date().timeIntervalSince(polishing) * 1000
        state = .idle
        live = ""
        return text.isEmpty ? raw : text
    }

    func cancel() {
        liveSetup?.cancel()
        liveSetup = nil
        stopCapture()
        MediaAudio.shared.end(.dictation)
        liveTranscriber?.cancel()
        liveTranscriber = nil
        try? FileManager.default.removeItem(at: file)
        live = ""
        state = .idle
    }

    private func stopCapture() {
        capture?.stop()
        capture = nil
        level = 0
    }

    // MARK: Debug: run a WAV file through the same pipeline (no microphone needed)

    #if DEBUG
    static var demoRunning = false
    private static var demoStarted = false
    private static let demoClock = Date()
    static func demoLog(_ s: String) { print(String(format: "[dictation %5.2fs] ", Date().timeIntervalSince(demoClock)) + s) }

    /// Launch argument `-demoDictateFile <path>`: plays the file through the live recognizer and the final path,
    /// in real time, and prints the live updates and the result (`xcrun simctl launch --console-pty`).
    /// `-demoDictateUI <path>` (TaskDetailView): plays the file into this dictation, so the live text shows in the reply box.
    func playDemo(_ path: String) async throws {
        let cap = try begin()
        try await cap.play(file: URL(fileURLWithPath: path))
    }

    static func runDemoIfRequested() {
        guard !demoStarted, let path = UserDefaults.standard.string(forKey: "demoDictateFile") else { return }
        demoStarted = true
        demoRunning = true
        Task { @MainActor in
            let d = Dictation()
            demoLog("demo start: \(path)")
            do {
                let cap = try d.begin()
                try await cap.play(file: URL(fileURLWithPath: path))
            } catch {
                demoLog("demo failed: \(error.localizedDescription)")
                return
            }
            demoLog("demo audio done, finishing")
            let text = await d.finish(api: nil)
            demoLog("demo final (\(d.engine)): \(text ?? "<nil>") state=\(d.state)")
            demoRunning = false
        }
    }
    #endif
}

// MARK: - Audio capture

/// Audio off the main thread: mic tap (or a file in debug builds) → 16 kHz mono 16-bit WAV for Whisper, plus the live recognizer.
final class AudioCapture: @unchecked Sendable {
    static let wavFormat = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: true)!

    private let lock = NSLock()
    private var file: AVAudioFile?
    private var converter: AVAudioConverter?
    private var live: LiveTranscriber?
    private var pending: [AVAudioPCMBuffer] = [] // audio before the live recognizer is ready
    private var pendingFrames: AVAudioFramePosition = 0
    private var engine: AVAudioEngine?
    private var lastLevel = Date.distantPast
    private let onLevel: @Sendable (Float) -> Void

    init(url: URL, onLevel: @escaping @Sendable (Float) -> Void) throws {
        try? FileManager.default.removeItem(at: url)
        file = try AVAudioFile(forWriting: url, settings: Self.wavFormat.settings, commonFormat: .pcmFormatInt16, interleaved: true)
        self.onLevel = onLevel
    }

    func startMic() throws {
        let engine = AVAudioEngine()
        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else {
            throw NSError(domain: "Dictation", code: 1, userInfo: [NSLocalizedDescriptionKey: tr("No microphone found.")])
        }
        input.installTap(onBus: 0, bufferSize: 2048, format: format) { [weak self] buffer, _ in self?.process(buffer) }
        engine.prepare()
        try engine.start()
        lock.withLock { self.engine = engine }
    }

    /// Stops the mic and closes the WAV file (it is complete after this).
    func stop() {
        let e = lock.withLock { () -> AVAudioEngine? in let e = engine; engine = nil; return e }
        e?.inputNode.removeTap(onBus: 0)
        e?.stop()
        lock.withLock {
            file = nil // closing the AVAudioFile writes the WAV header
            pending = []
        }
    }

    /// Hands the audio so far, then all new audio, to the live recognizer.
    func attach(_ t: LiveTranscriber) {
        let backlog = lock.withLock { () -> [AVAudioPCMBuffer] in
            live = t
            defer { pending = [] }
            return pending
        }
        for b in backlog { t.append(b) }
    }

    func process(_ buffer: AVAudioPCMBuffer) {
        let target: LiveTranscriber? = lock.withLock {
            guard let file else { return nil }
            if converter?.inputFormat != buffer.format { converter = AVAudioConverter(from: buffer.format, to: Self.wavFormat) }
            if let c = converter, let out = AudioCapture.convert(buffer, with: c) {
                do { try file.write(from: out) } catch { log.error("WAV write failed: \(error.localizedDescription, privacy: .public)") }
            }
            if live == nil, pendingFrames < AVAudioFramePosition(buffer.format.sampleRate * 120), let copy = buffer.copy() as? AVAudioPCMBuffer {
                pending.append(copy)
                pendingFrames += AVAudioFramePosition(buffer.frameLength)
            }
            return live
        }
        target?.append(buffer)
        reportLevel(buffer)
    }

    private func reportLevel(_ buffer: AVAudioPCMBuffer) {
        guard Date().timeIntervalSince(lastLevel) > 0.08, let data = buffer.floatChannelData, buffer.frameLength > 0 else { return }
        lastLevel = Date()
        let n = Int(buffer.frameLength)
        var sum: Float = 0
        for i in 0 ..< n { sum += data[0][i] * data[0][i] }
        let db = 10 * log10(max(sum / Float(n), 1e-10))
        onLevel(max(0, min(1, (db + 50) / 50)))
    }

    /// Converts one buffer (any rate/format) to `format`. Keeps the converter's state between calls (streaming).
    static func convert(_ buffer: AVAudioPCMBuffer, with converter: AVAudioConverter) -> AVAudioPCMBuffer? {
        let ratio = converter.outputFormat.sampleRate / buffer.format.sampleRate
        let capacity = AVAudioFrameCount(Double(buffer.frameLength) * ratio) + 32
        guard let out = AVAudioPCMBuffer(pcmFormat: converter.outputFormat, frameCapacity: capacity) else { return nil }
        var fed = false
        var error: NSError?
        let status = converter.convert(to: out, error: &error) { _, inputStatus in
            if fed { inputStatus.pointee = .noDataNow; return nil }
            fed = true
            inputStatus.pointee = .haveData
            return buffer
        }
        guard status != .error, error == nil, out.frameLength > 0 else { return nil }
        return out
    }

    #if DEBUG
    /// Feeds a sound file in real time (0.1 s chunks), as if it came from the mic.
    func play(file url: URL) async throws {
        let src = try AVAudioFile(forReading: url)
        let format = src.processingFormat
        let chunk = AVAudioFrameCount(format.sampleRate / 10)
        while src.framePosition < src.length {
            guard let b = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: chunk) else { break }
            try src.read(into: b, frameCount: chunk)
            if b.frameLength == 0 { break }
            process(b)
            try await Task.sleep(nanoseconds: 100_000_000)
        }
        // A second of silence, so the recognizer can settle like after a real pause.
        if let s = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(format.sampleRate)) {
            s.frameLength = s.frameCapacity
            if let d = s.floatChannelData { for c in 0 ..< Int(format.channelCount) { d[c].update(repeating: 0, count: Int(s.frameLength)) } }
            process(s)
        }
    }
    #endif
}

// MARK: - Live recognizer

/// The iPhone's own recognizer for the live text. Methods may be called from any thread.
protocol LiveTranscriber: AnyObject, Sendable {
    func append(_ buffer: AVAudioPCMBuffer)
    /// Ends the audio and returns the final live text (waits a few seconds at most).
    func finish() async -> String
    func cancel()
}

enum LiveSpeech {
    /// The best live recognizer for this iPhone, or nil when none can run (no permission, language not supported).
    /// nil: German and English side by side (DualLive).
    static func make(locale: Locale?, onText: @escaping @Sendable (String) -> Void) async -> LiveTranscriber? {
        guard let locale else { return await DualLive.make(onText: onText) }
        return await single(locale: locale, onText: onText)
    }

    static func single(locale: Locale, onDevice: Bool = true, onText: @escaping @Sendable (String) -> Void) async -> LiveTranscriber? {
        #if compiler(>=6.2)
        // SpeechAnalyzer needs the iOS 26 SDK (Xcode 26) to build; on older SDKs this part is left out.
        if #available(iOS 26, *), let t = await AnalyzerLive.make(locale: locale, onText: onText) { return t }
        #endif
        return await RecognizerLive.make(locale: locale, onDevice: onDevice, onText: onText)
    }

    /// Joins text pieces with one space where needed.
    static func join(_ a: String, _ b: String) -> String {
        if a.isEmpty { return b }
        if b.isEmpty { return a }
        return a.last!.isWhitespace || b.first!.isWhitespace ? a + b : a + " " + b
    }

    /// Waits until `done()` is true or the timeout ends.
    static func wait(seconds: Double, until done: () -> Bool) async {
        let end = Date().addingTimeInterval(seconds)
        while !done(), Date() < end { try? await Task.sleep(nanoseconds: 50_000_000) }
    }
}

/// German (on the iPhone) and English (Apple's server: two on-device recognizers cannot run at once) on the same audio. The text that reads more like its own language shows;
/// German wins when it is unclear (most dictation is German). Taskdesk still makes the final text.
final class DualLive: LiveTranscriber, @unchecked Sendable {
    private let lock = NSLock()
    private var de: LiveTranscriber?
    private var en: LiveTranscriber?
    private var texts: [String: String] = [:]
    private var shown = "de"

    static func make(onText: @escaping @Sendable (String) -> Void) async -> LiveTranscriber? {
        let dual = DualLive()
        let de = await LiveSpeech.single(locale: Locale(identifier: "de-DE")) { [weak dual] t in dual?.update("de", t, onText) }
        // English through SFSpeechRecognizer, never a second SpeechAnalyzer: iOS allows only a few analyzers at once
        // ("Maximum number of recognizers reached"), and the final transcription needs one of its own.
        let en = await RecognizerLive.make(locale: Locale(identifier: "en-US"), onDevice: false) { [weak dual] t in dual?.update("en", t, onText) }
        if de == nil || en == nil { // only one language available: no need to choose
            de?.cancel(); en?.cancel()
            return await LiveSpeech.single(locale: Locale(identifier: de == nil ? "en-US" : "de-DE"), onText: onText)
        }
        dual.lock.withLock { dual.de = de; dual.en = en }
        return dual
    }

    private func update(_ lang: String, _ text: String, _ onText: (String) -> Void) {
        let show: String? = lock.withLock {
            texts[lang] = text
            let pick = choose()
            let changed = pick != shown || pick == lang
            shown = pick
            return changed ? texts[pick] : nil
        }
        if let show { onText(show) }
    }

    /// Call with the lock held.
    private func choose() -> String {
        let d = texts["de"] ?? "", e = texts["en"] ?? ""
        let dw = d.split(separator: " ").count, ew = e.split(separator: " ").count
        // Too little text to tell: keep what shows. Also wait briefly before letting Apple's server English recognizer
        // steal the lead while on-device German is still warming up on the first words.
        guard max(dw, ew) >= 2 else { return shown }
        if d.isEmpty, shown == "de", ew < 5 { return "de" }
        let ds = Self.score(d, .german), es = Self.score(e, .english)
        let bias = shown == "de" ? 0.15 : -0.15 // German first, and no flicker between the two
        return es > ds + bias ? "en" : "de"
    }

    /// How much the text reads like the language (0...1), unconstrained so gibberish from a wrong-language recognizer
    /// is not forced to sum to 1.0 across only German and English.
    static func score(_ text: String, _ lang: NLLanguage) -> Double {
        guard !text.isEmpty else { return 0 }
        let r = NLLanguageRecognizer()
        r.processString(text)
        return r.languageHypotheses(withMaximum: 5)[lang] ?? 0
    }

    func append(_ buffer: AVAudioPCMBuffer) {
        let (d, e) = lock.withLock { (de, en) }
        d?.append(buffer)
        e?.append(buffer)
    }

    func finish() async -> String {
        let (d, e) = lock.withLock { (de, en) }
        async let df = d?.finish() ?? ""
        async let ef = e?.finish() ?? ""
        let (dt, et) = await (df, ef)
        return lock.withLock {
            texts["de"] = dt
            texts["en"] = et
            return texts[choose()] ?? ""
        }
    }

    func cancel() {
        let (d, e) = lock.withLock { (de, en) }
        d?.cancel()
        e?.cancel()
    }
}

/// SFSpeechRecognizer (iOS 10+): on the device when the iPhone supports it, with punctuation.
final class RecognizerLive: LiveTranscriber, @unchecked Sendable {
    private let request = SFSpeechAudioBufferRecognitionRequest()
    private var task: SFSpeechRecognitionTask?
    private let lock = NSLock()
    private var committed = "" // earlier utterances: on-device recognition may start fresh after a pause
    private var current = ""
    private var done = false

    static func make(locale: Locale, onDevice: Bool = true, onText: @escaping @Sendable (String) -> Void) async -> RecognizerLive? {
        let status = SFSpeechRecognizer.authorizationStatus() == .notDetermined
            ? await withCheckedContinuation { c in SFSpeechRecognizer.requestAuthorization { c.resume(returning: $0) } }
            : SFSpeechRecognizer.authorizationStatus()
        guard status == .authorized else { log.info("Live text off: speech recognition not allowed"); return nil }
        guard let r = SFSpeechRecognizer(locale: locale) ?? SFSpeechRecognizer(), r.isAvailable else {
            log.info("Live text off: no recognizer for \(locale.identifier, privacy: .public)")
            return nil
        }
        return RecognizerLive(recognizer: r, onDevice: onDevice, onText: onText)
    }

    private init(recognizer: SFSpeechRecognizer, onDevice: Bool, onText: @escaping @Sendable (String) -> Void) {
        request.shouldReportPartialResults = true
        request.addsPunctuation = true
        request.taskHint = .dictation
        if onDevice, recognizer.supportsOnDeviceRecognition { request.requiresOnDeviceRecognition = true }
        task = recognizer.recognitionTask(with: request) { [weak self] result, error in
            guard let self else { return }
            if let result {
                let s = result.bestTranscription.formattedString
                let text = self.lock.withLock { () -> String in
                    // A new utterance that does not repeat the earlier ones: keep those in front.
                    if !self.current.isEmpty, !s.hasPrefix(self.current.prefix(8)), s.count < self.current.count / 2 {
                        self.committed = LiveSpeech.join(self.committed, self.current)
                    }
                    self.current = s
                    return self.committed.isEmpty || s.hasPrefix(self.committed) ? s : LiveSpeech.join(self.committed, s)
                }
                onText(text)
            }
            if let error { log.info("Live recognizer ended: \(error.localizedDescription, privacy: .public)") }
            if error != nil || result?.isFinal == true { self.lock.withLock { self.done = true } }
        }
    }

    private var text: String {
        lock.withLock { committed.isEmpty || current.hasPrefix(committed) ? current : LiveSpeech.join(committed, current) }
    }

    func append(_ buffer: AVAudioPCMBuffer) { request.append(buffer) }

    func finish() async -> String {
        request.endAudio()
        await LiveSpeech.wait(seconds: 3) { lock.withLock { done } }
        task?.cancel()
        return text
    }

    func cancel() { task?.cancel() }
}

#if compiler(>=6.2)
/// SpeechAnalyzer + SpeechTranscriber (iOS 26): on the device, long-form, with volatile (live) results.
@available(iOS 26, *)
final class AnalyzerLive: LiveTranscriber, @unchecked Sendable {
    private let analyzer: SpeechAnalyzer
    private let input: AsyncStream<AnalyzerInput>.Continuation
    private let format: AVAudioFormat
    private let lock = NSLock()
    private var finalized = ""
    private var volatile = ""
    private var results: Task<Void, Never>?

    static func make(locale: Locale, onText: @escaping @Sendable (String) -> Void) async -> AnalyzerLive? {
        guard SpeechTranscriber.isAvailable, let loc = await SpeechTranscriber.supportedLocale(equivalentTo: locale) else { return nil }
        let transcriber = SpeechTranscriber(locale: loc, transcriptionOptions: [], reportingOptions: [.volatileResults, .fastResults], attributeOptions: [])
        do {
            // One-time download of the language model (the capture keeps the audio meanwhile).
            if let request = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) {
                try await request.downloadAndInstall()
            }
            guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber]) else { return nil }
            let (stream, continuation) = AsyncStream.makeStream(of: AnalyzerInput.self)
            let analyzer = SpeechAnalyzer(modules: [transcriber])
            try await analyzer.start(inputSequence: stream)
            let live = AnalyzerLive(analyzer: analyzer, input: continuation, format: format)
            live.listen(transcriber, onText: onText)
            return live
        } catch {
            log.error("SpeechAnalyzer failed: \(error.localizedDescription, privacy: .public)")
            return nil
        }
    }

    private init(analyzer: SpeechAnalyzer, input: AsyncStream<AnalyzerInput>.Continuation, format: AVAudioFormat) {
        self.analyzer = analyzer
        self.input = input
        self.format = format
    }

    private var inputConverter: AVAudioConverter?

    private func listen(_ transcriber: SpeechTranscriber, onText: @escaping @Sendable (String) -> Void) {
        results = Task { [weak self] in
            do {
                for try await r in transcriber.results {
                    guard let self else { return }
                    let s = String(r.text.characters)
                    let text = self.lock.withLock { () -> String in
                        if r.isFinal { self.finalized = LiveSpeech.join(self.finalized, s); self.volatile = "" } else { self.volatile = s }
                        return LiveSpeech.join(self.finalized, self.volatile)
                    }
                    onText(text)
                }
            } catch {
                log.info("SpeechAnalyzer results ended: \(error.localizedDescription, privacy: .public)")
            }
        }
    }

    func append(_ buffer: AVAudioPCMBuffer) {
        let converted: AVAudioPCMBuffer? = lock.withLock {
            if buffer.format == format { return buffer }
            if inputConverter?.inputFormat != buffer.format { inputConverter = AVAudioConverter(from: buffer.format, to: format) }
            return inputConverter.flatMap { AudioCapture.convert(buffer, with: $0) }
        }
        if let converted { input.yield(AnalyzerInput(buffer: converted)) }
    }

    func finish() async -> String {
        input.finish()
        let analyzer = self.analyzer
        let finishing = Task { try? await analyzer.finalizeAndFinishThroughEndOfInput() }
        let results = self.results
        await withTaskGroup(of: Void.self) { group in
            group.addTask { await finishing.value; await results?.value }
            group.addTask { try? await Task.sleep(nanoseconds: 4_000_000_000) }
            await group.next()
            group.cancelAll()
        }
        // Always end the analyzer here (also after the timeout), so it frees its recognizer before the next one starts.
        await analyzer.cancelAndFinishNow()
        results?.cancel()
        return lock.withLock { LiveSpeech.join(finalized, volatile) }
    }

    func cancel() {
        input.finish()
        results?.cancel()
        let analyzer = self.analyzer
        Task { await analyzer.cancelAndFinishNow() }
    }
}
#endif

// MARK: - Views

/// The mic button: tap to start, tap again to stop. With `text`, the words appear in the text box live while you speak
/// and the final text replaces them; with `insert`, the final text is handed over at the end.
struct DictateButton: View {
    @ObservedObject var dictation: Dictation
    let api: API?
    let text: Binding<String>

    var body: some View {
        Button {
            Task {
                if dictation.state == .recording {
                    let t = await dictation.finish(api: api)
                    text.wrappedValue = dictation.boxText(t)
                } else if !dictation.busy {
                    dictation.prefix = text.wrappedValue
                    await dictation.start()
                }
            }
        } label: {
            ZStack {
                if dictation.state == .recording {
                    Circle().fill(Color.red.opacity(0.18)).frame(width: 30 + CGFloat(dictation.level) * 14, height: 30 + CGFloat(dictation.level) * 14)
                    Image(systemName: "stop.circle.fill").font(.largeTitle).foregroundStyle(Palette.danger)
                } else if dictation.busy {
                    ShimmerMark(size: 24).frame(width: 30, height: 30)
                } else {
                    Image(systemName: "mic.circle").font(.largeTitle)
                }
            }
            .frame(width: 36, height: 36)
        }
        .accessibilityLabel(dictation.state == .recording ? tr("Stop dictation") : tr("Dictate"))
        .onChange(of: dictation.live) { _, live in
            guard dictation.state != .idle, !live.isEmpty else { return }
            text.wrappedValue = LiveSpeech.join(dictation.prefix, live)
        }
    }
}

/// One line under the text box while dictation works or when it failed. Says where the final text is made.
struct DictationStatus: View {
    @ObservedObject var dictation: Dictation
    /// The voice reply bar shows the recording itself (VoiceRecordingBar): no "Listening…" line then.
    var quietWhileRecording = false

    var body: some View {
        switch dictation.state {
        case .recording where quietWhileRecording: EmptyView()
        case .recording:
            Label(tr("Listening… tap ■ to stop"), systemImage: "waveform")
                .font(.caption).foregroundStyle(.red).lineLimit(2)
        case .transcribing where dictation.engine == .apple:
            Label(dictation.downloadingModel ? tr("Downloading Apple's speech model…") : tr("Transcribing on this {device}…", ["device": Device.name]), systemImage: dictation.downloadingModel ? "arrow.down.circle" : "waveform")
                .font(.caption).foregroundStyle(.secondary).lineLimit(2).shimmer()
        case .transcribing:
            Label(Host.isServer ? tr("Transcribing on the server…") : tr("Transcribing in Taskdesk…"), systemImage: "waveform")
                .font(.caption).foregroundStyle(.secondary).lineLimit(2).shimmer()
        case .polishing:
            Label(dictation.engine == .live ? (SpeechToText.onDevice ? tr("Apple's speech to text failed · cleaning up the live text…") : tr("Taskdesk not reached · cleaning up…")) : tr("Cleaning up…"), systemImage: "sparkles")
                .font(.caption).foregroundStyle(.secondary).shimmer()
        case let .failed(msg): Label(msg, systemImage: "exclamationmark.circle").font(.caption).foregroundStyle(.red).onTapGesture { dictation.state = .idle }
        case .idle: EmptyView()
        }
    }

}
