import SwiftUI

// Settings › Voice as the web shows it (web/VoiceSettings.tsx, server/routes/speech.ts): the speech service of the server
// or computer (Automatic, Off, its local models with their download, the cloud services and the person's key for one),
// the "Use Gemini" recommendation, the Advanced switches with the clean-up model, and the language search. The phone
// only shows and asks: downloads run on the server, and a key typed here goes straight into its call (never kept, shown
// or logged on the phone).

/// The page's state: the person's choices and, from a server that has it, the whole status (GET /api/speech).
@MainActor
final class VoiceSpeech: ObservableObject {
    @Published var prefs: DictationPrefs.Prefs?
    @Published var appLanguage = "en"
    /// nil: an older server (only /api/speech/prefs) or not loaded yet.
    @Published var status: SpeechStatus?
    @Published var error: String?
    /// What the last change said (a key that works, a model in use).
    @Published var note: String?
    private var api: API?
    private var poll: Task<Void, Never>?

    func load(_ api: API?) async {
        guard let api else { return }
        self.api = api
        do {
            let s = try await api.speechStatus()
            status = s
            prefs = s.prefs
            if let a = s.appLanguage { appLanguage = a }
            error = nil
        } catch {
            // A server before the phone's Speech service: the languages, dictionary and snippets alone.
            do {
                let p = try await api.dictationPrefs()
                prefs = p.prefs
                appLanguage = p.appLanguage
                self.error = nil
            } catch let e {
                self.error = e.localizedDescription
            }
        }
        watchDownloads()
    }

    /// While a model downloads or is checked on the server, look every second (as the web does).
    private func watchDownloads() {
        let busy = status?.models.contains { $0.state == "downloading" || $0.state == "verifying" } ?? false
        if !busy { poll?.cancel(); poll = nil; return }
        guard poll == nil else { return }
        poll = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 1_000_000_000)
                guard let self, !Task.isCancelled, let api = self.api, let s = try? await api.speechStatus() else { continue }
                self.status = s
                if !s.models.contains(where: { $0.state == "downloading" || $0.state == "verifying" }) { self.poll = nil; return }
            }
        }
    }

    func stop() { poll?.cancel(); poll = nil }

    /// Saves some choices (POST /api/speech/prefs) and reads the status again.
    func save(_ patch: [String: Any]) async {
        guard let api else { return }
        do {
            prefs = try await api.saveDictationPrefs(patch)
            if status != nil { status = try? await api.speechStatus() }
            error = nil
            watchDownloads()
        } catch {
            self.error = error.localizedDescription
        }
    }

    func useModel(_ id: String) async {
        guard let api else { return }
        do {
            try await api.useSpeechModel(id)
            if let s = try? await api.speechStatus() { status = s; prefs = s.prefs }
            error = nil
            watchDownloads()
        } catch {
            self.error = error.localizedDescription
        }
    }

    func reload() async {
        guard let api, let s = try? await api.speechStatus() else { return }
        status = s
        prefs = s.prefs
        watchDownloads()
    }

    // MARK: The web's rules (web/VoiceSettings.tsx, web/speech.ts)

    static let recommendedCloud = "gemini"
    /// A local model's role in words. Where Apple Speech runs (`apple`: the service's Mac or this iPhone) it is the
    /// recommended pick, so no local model is called Recommended there (web/speech.ts shownRole).
    static func roleName(_ role: String?, apple: Bool = false) -> String? {
        switch role {
        case "recommended": return apple ? nil : tr("Recommended")
        case "faster": return tr("Faster")
        case "accurate": return tr("More accurate")
        default: return nil
        }
    }
    private static let roleOrder = ["recommended", "faster", "accurate"]
    /// "731 MB", "2.4 GB".
    static func size(_ bytes: Double) -> String {
        bytes >= 1e9 ? String(format: "%.1f GB", bytes / 1e9) : "\(max(1, Int((bytes / 1e6).rounded()))) MB"
    }
    /// Download progress in whole percent; 100 only once checked.
    static func percent(_ downloaded: Double, _ size: Double) -> Int { size > 0 ? min(99, Int(downloaded * 100 / size)) : 0 }
    static func cloudName(_ c: SpeechStatus.Cloud) -> String { c.id == "xai" ? "Grok Voice Transcribe" : c.label } // i18n-ignore (a product name)
    static let apple = "Apple Speech" // i18n-ignore (a product name)

    /// The local models worth offering: the catalog's picks for the person's languages, the downloaded ones, the one in use.
    var localModels: [SpeechStatus.Model] {
        guard let s = status, s.supported else { return [] }
        let rank = { (m: SpeechStatus.Model) in m.role.flatMap { Self.roleOrder.firstIndex(of: $0) } ?? 9 }
        return s.models.filter { $0.role != nil || $0.state == "installed" || $0.active }.sorted { rank($0) < rank($1) }
    }
    /// The server's choice as one value: auto, off, apple, local:<id>, cloud:<provider>.
    var value: String {
        guard let p = prefs else { return "" }
        let e = p.engine ?? "auto"
        if e == "cloud", let c = p.cloud { return "cloud:\(c.provider)" }
        if e == "local", let m = p.model { return "local:\(m)" }
        return ["apple", "off", "auto"].contains(e) ? e : ""
    }
    /// What Automatic uses now (a downloaded model, the server's whisper.cpp or a cloud key).
    var autoName: String {
        guard let r = status?.route, r.engine != "none", r.engine != "off" else { return "" }
        return r.label
    }
    var here: String { Host.isServer ? tr("On this server") : tr("On this computer") }
    /// The cloud service in use, when speech goes to one.
    var cloud: SpeechStatus.Cloud? {
        guard prefs?.engine == "cloud", let p = prefs?.cloud?.provider else { return nil }
        return status?.cloud.first { $0.id == p }
    }
    var loading: SpeechStatus.Model? { status?.models.first { $0.active && ($0.state == "downloading" || $0.state == "verifying") } }
    var failed: SpeechStatus.Model? { status?.models.first { $0.active && $0.error != nil } }
    /// No cloud service transcribes yet: the cloud is more accurate, and Gemini's free tier needs no card. Not while
    /// Apple Speech transcribes (the recommended default on a Mac, web/VoiceSettings.tsx).
    var recommend: Bool {
        guard let s = status else { return false }
        return s.route.engine != "cloud" && s.route.engine != "apple" && s.cloud.contains { $0.id == Self.recommendedCloud }
    }
    /// The line under the Speech service: a download, a failure, too slow, or what it is.
    var sub: String {
        if let m = loading {
            return m.state == "verifying" ? tr("Checking {name}…", ["name": m.name]) : tr("Downloading {name}… {p}%", ["name": m.name, "p": Self.percent(m.downloaded ?? 0, m.size)])
        }
        if let m = failed, let e = m.error { return e }
        if status?.route.slow == true, (prefs?.engine ?? "auto") == "auto" {
            return Host.isServer ? tr("Local speech to text is too slow on this server. Add a cloud key, or pick a faster model.") : tr("Local speech to text is too slow on this computer. Add a cloud key, or pick a faster model.")
        }
        return tr("Where your speech is turned into text.")
    }
    /// The line under the Speech service only when it says more than what it is: a download, a failure, too slow.
    var alert: String? {
        let slow = status?.route.slow == true && (prefs?.engine ?? "auto") == "auto"
        return loading != nil || failed?.error != nil || slow ? sub : nil
    }
    /// The Speech service row's value.
    var summary: String {
        switch value {
        case "auto": return autoName.isEmpty ? tr("Automatic") : "\(tr("Automatic")) · \(autoName)"
        case "off": return tr("Off")
        case "apple": return Self.apple
        case let v where v.hasPrefix("local:"): return status?.models.first { $0.id == String(v.dropFirst(6)) }?.name ?? String(v.dropFirst(6))
        case let v where v.hasPrefix("cloud:"): return status?.cloud.first { $0.id == String(v.dropFirst(6)) }.map(Self.cloudName) ?? String(v.dropFirst(6))
        default: return tr("Not set")
        }
    }
    /// The languages to offer for adding: the common ones and every local model's (web/speech.ts speechLanguageChoices).
    func offered(_ mine: [String]) -> [String] {
        var all = LanguageAdd.common
        for m in status?.models ?? [] { for l in m.languages where l.range(of: "^[a-z]{2,3}$", options: .regularExpression) != nil && !all.contains(l) { all.append(l) } }
        return all.filter { !mine.contains($0) }
    }
}

/// Where each provider makes an API key (the key sheet links there).
enum SpeechKeyPages {
    static let pages: [String: String] = [
        "openai": "https://platform.openai.com/api-keys",
        "openrouter": "https://openrouter.ai/settings/keys",
        "gemini": "https://aistudio.google.com/app/apikey",
        "xai": "https://console.x.ai/",
        "elevenlabs": "https://elevenlabs.io/app/settings/api-keys",
    ]
}

/// One choice of the Speech service page: its name, a second line, and a tick when it is in use.
private struct SpeechOption: View {
    let title: String
    var sub: String?
    let selected: Bool
    var disabled = false
    let pick: () -> Void
    var body: some View {
        Button(action: pick) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).foregroundStyle(disabled ? Palette.inkFaint : Palette.ink)
                    if let sub, !sub.isEmpty { Text(sub).font(.footnote).foregroundStyle(.secondary) }
                }
                Spacer()
                if selected { Image(systemName: "checkmark").foregroundStyle(Palette.live) }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(disabled)
    }
}

/// Settings › Voice › Speech service: who turns speech into text. On the iPhone first Apple's speech to text on this
/// device (its own choice); then, as on the web, the server's (or computer's) choice: Automatic, Off, its local models
/// and the cloud services with the person's key.
struct SpeechServiceView: View {
    @EnvironmentObject var store: Store
    @ObservedObject var speech: VoiceSpeech
    @AppStorage(SpeechToText.key) private var speechToText = SpeechToText.standard
    @State private var askKey: SpeechStatus.Cloud?
    @State private var changeKey = false
    @State private var url = ""
    private var onDevice: Bool { speechToText == SpeechToText.device && SpeechToText.deviceAvailable }

    var body: some View {
        Form {
            Section {
                SpeechOption(
                    title: SpeechToText.deviceAvailable ? tr("This {device} (Apple, on device)", ["device": Device.name]) : tr("This {device} · Needs iOS 26", ["device": Device.name]),
                    sub: tr("The audio stays on this {device}; Taskdesk gets only the text. Voice messages are always transcribed by Taskdesk.", ["device": Device.name]),
                    selected: onDevice, disabled: !SpeechToText.deviceAvailable
                ) { speechToText = SpeechToText.device }
            } header: { Text(tr("On this {device}", ["device": Device.name])) }
            if let s = speech.status {
                Section {
                    if (speech.prefs?.engine ?? "auto") == "auto" {
                        SpeechOption(title: tr("Automatic"), sub: speech.autoName, selected: !onDevice && speech.value == "auto") { pick("auto") }
                    }
                    SpeechOption(title: tr("Off"), selected: !onDevice && speech.value == "off") { pick("off") }
                    if s.apple?.available == true {
                        SpeechOption(title: VoiceSpeech.apple, sub: tr("On this Mac"), selected: !onDevice && speech.value == "apple") { pick("apple") }
                    }
                    ForEach(speech.localModels) { m in
                        SpeechOption(title: m.name, sub: modelLine(m, apple: s.apple?.available == true || SpeechToText.deviceAvailable), selected: !onDevice && speech.value == "local:\(m.id)", disabled: m.state != "installed" && !s.canDownload) { pick("local:\(m.id)") }
                    }
                } header: { Text(Host.isServer ? tr("Taskdesk (server)") : tr("Taskdesk (your computer)")) } footer: {
                    Text(speech.sub)
                }
                Section {
                    ForEach(s.cloud) { c in
                        SpeechOption(title: VoiceSpeech.cloudName(c), sub: c.id == VoiceSpeech.recommendedCloud ? tr("Recommended · free to start") : nil, selected: !onDevice && speech.value == "cloud:\(c.id)") { pick("cloud:\(c.id)") }
                    }
                } header: { Text(tr("Cloud · most accurate")) } footer: {
                    if speech.recommend && !onDevice { SpeechRecommend(speech: speech, pick: { pick("cloud:\(VoiceSpeech.recommendedCloud)") }) }
                }
                if !onDevice, let c = speech.cloud { cloudRows(s, c) }
            }
            if let e = speech.error ?? speech.note {
                Section { Text(e).font(.footnote).foregroundStyle(speech.error != nil ? Palette.danger : .secondary) }
            }
        }
        .navigationTitle(tr(SettingsTree.Voice.transcribeWith))
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { url = speech.prefs?.cloud?.url ?? "" }
        .sheet(item: $askKey) { c in
            SpeechKeySheet(cloud: c, url: url, picking: true) { text in
                speech.note = text
                speechToText = SpeechToText.taskdesk
                Task { await speech.save(["engine": "cloud", "cloud": ["provider": c.id]]) }
            }
            .environmentObject(store)
        }
        .sheet(isPresented: $changeKey) {
            if let c = speech.cloud {
                SpeechKeySheet(cloud: c, url: url, picking: false) { text in
                    speech.note = text
                    Task { await speech.reload() }
                }
                .environmentObject(store)
            }
        }
    }

    private func modelLine(_ m: SpeechStatus.Model, apple: Bool) -> String {
        if m.state == "downloading" { return tr("Downloading {name}… {p}%", ["name": m.name, "p": VoiceSpeech.percent(m.downloaded ?? 0, m.size)]) }
        if m.state == "verifying" { return tr("Checking {name}…", ["name": m.name]) }
        return [VoiceSpeech.roleName(m.role, apple: apple), VoiceSpeech.size(m.size)].compactMap { $0 }.joined(separator: " · ")
    }

    /// The web's pick: a cloud service without a key asks for the key first (switching only once it works); a custom
    /// address may need none. Any server choice makes this iPhone use Taskdesk again.
    private func pick(_ v: String) {
        guard let s = speech.status else { return }
        speech.note = nil
        if v.hasPrefix("cloud:") {
            let provider = String(v.dropFirst(6))
            if let c = s.cloud.first(where: { $0.id == provider }), !c.hasKey, s.keysHere, provider != "custom" {
                askKey = c
                return
            }
            let was = onDevice
            speechToText = SpeechToText.taskdesk
            if v == speech.value && !was { return }
            var cloud: [String: Any] = ["provider": provider]
            if let cur = speech.prefs?.cloud, cur.provider == provider {
                if let m = cur.model { cloud["model"] = m }
                if let u = cur.url { cloud["url"] = u }
            }
            Task { await speech.save(["engine": "cloud", "cloud": cloud]) }
            return
        }
        let was = onDevice
        speechToText = SpeechToText.taskdesk
        if v == speech.value && !was { return }
        if v.hasPrefix("local:") { Task { await speech.useModel(String(v.dropFirst(6))) }; return }
        Task { await speech.save(["engine": v]) }
    }

    /// The cloud service in use: a custom address, Gemini's free tier, and the person's key.
    @ViewBuilder private func cloudRows(_ s: SpeechStatus, _ c: SpeechStatus.Cloud) -> some View {
        Section {
            if c.id == "custom" {
                LabeledContent(tr("Address")) {
                    TextField("http://localhost:8000/v1", text: $url) // i18n-ignore (an example address)
                        .multilineTextAlignment(.trailing)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .submitLabel(.done)
                        .onSubmit {
                            guard url != (speech.prefs?.cloud?.url ?? "") else { return }
                            Task { await speech.save(["cloud": ["provider": c.id, "url": url]]) }
                        }
                }
            }
            if c.id == "gemini" {
                VStack(alignment: .leading, spacing: 4) {
                    Text(tr("Free tier"))
                    Text(tr("A key from Google AI Studio (aistudio.google.com) of a personal Google account transcribes free, without a card (work accounts often need billing). Google may use free-tier audio to improve its products; with billing it does not.")).font(.footnote).foregroundStyle(.secondary)
                }
            }
            if s.keysHere {
                LabeledContent(tr("{name} key", ["name": c.label])) {
                    HStack(spacing: 8) {
                        Badge(c.hasKey ? tr("Saved") : tr("Not set"))
                        Button(c.hasKey ? tr("Change key…") : tr("Add key…")) { changeKey = true }.buttonStyle(.borderless)
                    }
                }
            } else {
                LabeledContent(tr("{name} key", ["name": c.label]), value: c.hasKey ? tr("Saved") : tr("Not set"))
                if !c.hasKey, let page = SpeechKeyPages.pages[c.id], let link = URL(string: page) {
                    Link(tr("{name} API keys", ["name": c.label]) + " · " + (link.host ?? page), destination: link)
                }
            }
        } footer: {
            if s.keysHere {
                Text(c.hasKey ? tr("Saved and checked.") : c.id == "custom" ? tr("Only if your server needs one.") : tr("Needed to transcribe with {name}.", ["name": c.label]))
            } else if !c.hasKey {
                Text(tr("On this server the key goes into /etc/taskdesk/env as TASKDESK_SECRET_{name}", ["name": c.key]))
            }
        }
    }
}

/// The recommendation while no cloud service transcribes: the cloud is more accurate, and Gemini is free to start.
struct SpeechRecommend: View {
    @ObservedObject var speech: VoiceSpeech
    let pick: () -> Void
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(tr("For the best transcripts, use a paid cloud service. Recommended: Gemini, free to start without a card."))
            Button(tr("Use Gemini"), action: pick).font(.footnote.weight(.semibold))
        }
    }
}

/// Add, change or remove a cloud speech key. The server tries a new key with one second of quiet audio and keeps it
/// only when the service takes it (a 422 says why). The key lives only in this sheet's field and the one request: it
/// is never kept on the phone, shown again or logged.
struct SpeechKeySheet: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    let cloud: SpeechStatus.Cloud
    let url: String
    let picking: Bool
    let done: (String) -> Void
    @State private var key = ""
    @State private var busy = ""
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    SecureField(cloud.hasKey ? tr("New key") : tr("Paste your {name} key", ["name": cloud.label]), text: $key)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .disabled(!busy.isEmpty)
                        .onSubmit { submit() }
                    if let page = SpeechKeyPages.pages[cloud.id], let link = URL(string: page) {
                        Link(tr("{name} API keys", ["name": cloud.label]) + " · " + (link.host ?? page), destination: link)
                    }
                } footer: {
                    if let error {
                        Text(error).foregroundStyle(Palette.danger)
                    } else {
                        Text(picking
                            ? tr("{name} needs your API key. Taskdesk tries it with one second of quiet audio and switches to {name} only when {name} takes it.", ["name": cloud.label])
                            : tr("Taskdesk tries the key with one second of quiet audio and saves it only when {name} takes it.", ["name": cloud.label]))
                    }
                }
                if cloud.hasKey {
                    Section {
                        Button(role: .destructive) { Task { await run("") } } label: { Text(busy == "remove" ? tr("Removing…") : tr("Remove key")) }
                            .disabled(!busy.isEmpty)
                    }
                }
            }
            .navigationTitle(cloud.hasKey ? tr("Change {name} key", ["name": cloud.label]) : tr("Add {name} key", ["name": cloud.label]))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(tr("Cancel")) { key = ""; dismiss() }.disabled(!busy.isEmpty) }
                ToolbarItem(placement: .confirmationAction) {
                    Button(busy == "check" ? tr("Checking…") : picking ? tr("Check and use") : tr("Check and save")) { submit() }
                        .disabled(key.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !busy.isEmpty)
                        .shimmer(busy == "check")
                }
            }
            .interactiveDismissDisabled(!busy.isEmpty)
        }
        .onDisappear { key = "" }
    }

    private func submit() {
        let k = key.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !k.isEmpty, busy.isEmpty else { return }
        Task { await run(k) }
    }

    private func run(_ value: String) async {
        guard let api = store.api else { return }
        busy = value.isEmpty ? "remove" : "check"
        error = nil
        do {
            _ = try await api.setSpeechKey(provider: cloud.id, value: value, url: cloud.id == "custom" ? url : nil)
            key = ""
            busy = ""
            done(value.isEmpty
                ? tr("{name} key removed.", ["name": cloud.label])
                : picking ? tr("{name} key works. Speech is now transcribed with {name}.", ["name": cloud.label]) : tr("{name} key works and is saved.", ["name": cloud.label]))
            dismiss()
        } catch {
            busy = ""
            self.error = error.localizedDescription
        }
    }
}

/// Settings › Voice › Advanced: what happens to a transcript after the speech became text (the web's Advanced).
struct VoiceAdvancedSection: View {
    @ObservedObject var speech: VoiceSpeech
    private typealias V = SettingsTree.Voice

    var body: some View {
        if let p = speech.prefs {
            Section {
                Toggle(tr(V.skipSilence), isOn: Binding(get: { p.filterSilence ?? true }, set: { on in speech.prefs?.filterSilence = on; Task { await speech.save(["filterSilence": on]) } }))
                    .tint(Palette.live)
                Toggle(tr(V.removeFillers), isOn: Binding(get: { p.removeFillers ?? true }, set: { on in speech.prefs?.removeFillers = on; Task { await speech.save(["removeFillers": on]) } }))
                    .tint(Palette.live)
                Toggle(isOn: Binding(get: { p.cleanup?.on ?? true }, set: { on in
                    speech.prefs?.cleanup = SpeechCleanup(on: on, model: p.cleanup?.model)
                    Task { await speech.save(["cleanup": ["on": on]]) }
                })) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(tr(V.cleanup))
                        Text(tr("Fixes punctuation and spoken corrections with a fast model. Only text, never audio.")).font(.footnote).foregroundStyle(.secondary)
                    }
                }
                .tint(Palette.live)
                if p.cleanup?.on ?? true, let s = speech.status, !s.cleanupChoices.isEmpty { cleanupModel(s, p) }
            } header: { Text(tr(V.advanced)) }
        }
    }

    /// The server's display name of a clean-up model, else (older servers) the id.
    private static func modelName(_ m: String, _ labels: [String: String]? = nil) -> String {
        if let l = labels?[m], !l.isEmpty { return l }
        return ["sonnet", "haiku", "opus"].contains(m) ? m.prefix(1).uppercased() + m.dropFirst() : m
    }

    /// Automatic (nil: a cheap model of the main provider, then the next subscription when that one is out; the
    /// server's `autoCleanupModels`) or one fixed model of the person's providers, as on the web.
    @ViewBuilder private func cleanupModel(_ s: SpeechStatus, _ p: DictationPrefs.Prefs) -> some View {
        let rec = s.cleanupDefault
        let recName = rec.map { r in Self.modelName(r.model, s.cleanupChoices.first { $0.provider == r.provider }?.labels) }
        VStack(alignment: .leading, spacing: 2) {
            Picker(tr(V.cleanupModel), selection: Binding<SpeechModelRef?>(get: { p.cleanup?.model }, set: { picked in
                speech.prefs?.cleanup = SpeechCleanup(on: true, model: picked)
                let model: Any = picked.map { ["provider": $0.provider, "model": $0.model] } ?? NSNull()
                Task { await speech.save(["cleanup": ["model": model]]) }
            })) {
                Text(recName.map { tr("Automatic · {model}", ["model": $0]) } ?? tr("Automatic")).tag(SpeechModelRef?.none)
                ForEach(s.cleanupChoices, id: \.provider) { c in
                    Section(c.name) {
                        ForEach(c.models, id: \.self) { m in
                            Text(Self.modelName(m, c.labels)).tag(SpeechModelRef?.some(SpeechModelRef(provider: c.provider, model: m)))
                        }
                    }
                }
            }
            Text(tr("Automatic: a cheap, fast model of your main AI provider, and the next of your subscriptions when it runs out.")).font(.footnote).foregroundStyle(.secondary)
        }
    }
}

/// The "Add a language" search (web/langsearch.ts, the web's LanguageAdd): empty, the suggested languages (this
/// phone's, then the most spoken ones) and below them every language A–Z; a query finds a language by its name here,
/// its own name ("Deutsch") or its code, without accents.
enum LanguageAdd {
    /// Languages most speech engines know (web/speech.ts COMMON_LANGUAGES).
    static let common = ["en", "de", "fr", "es", "it", "pt", "nl", "pl", "tr", "sv", "da", "no", "fi", "cs", "ru", "uk", "ja", "zh", "ko", "ar", "hi"]

    struct Row: Equatable, Identifiable { var code: String; var name: String; var native: String; var id: String { code } }

    /// Exact matches for the code or native name rank beside an exact display name.
    static func score(_ row: Row, _ query: String) -> Int {
        let full = SearchMatch.terms(query).joined(separator: " ")
        if full.isEmpty || SearchMatch.fold(row.code) == full || SearchMatch.fold(row.native) == full { return 0 }
        return SearchMatch.score([row.name, row.native, row.code], query) ?? -1
    }

    /// Empty query: the suggested ones first (in their order), then the others A–Z. A query: best matches first, then A–Z.
    static func list(_ rows: [Row], _ query: String, suggested: [String]) -> (suggested: [Row], rest: [Row]) {
        let az = { (a: Row, b: Row) in a.name.localizedCompare(b.name) == .orderedAscending }
        if SearchMatch.terms(query).isEmpty {
            let top = suggested.compactMap { c in rows.first { $0.code == c } }
            return (top, rows.filter { !suggested.contains($0.code) }.sorted(by: az))
        }
        let hits = rows.map { ($0, score($0, query)) }.filter { $0.1 >= 0 }
        return ([], hits.sorted { $0.1 != $1.1 ? $0.1 < $1.1 : az($0.0, $1.0) }.map(\.0))
    }

    /// The languages to suggest: the phone's own, then the most spoken ones; only offered ones, at most 6.
    static func suggest(_ offered: [String], device: [String]) -> [String] {
        var out: [String] = []
        for c in device.map({ String($0.split(separator: "-").first ?? "").lowercased() }) + ["en", "de", "es", "fr", "it", "pt"] {
            if offered.contains(c) && !out.contains(c) { out.append(c) }
            if out.count == 6 { break }
        }
        return out
    }

    static func native(_ code: String) -> String {
        let n = Locale(identifier: code).localizedString(forLanguageCode: code) ?? ""
        return n == code ? "" : n
    }
}
