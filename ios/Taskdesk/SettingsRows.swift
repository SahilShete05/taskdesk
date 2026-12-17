import PhotosUI
import SwiftUI

// Rows of Settings pages that need more than a toggle: the profile picture, the default folder of new tasks, and the
// dictation test, languages, dictionary and snippets. Their labels and places are the spec's (SettingsTree,
// web/settings.cases.json); what they read and write is what the web's Settings does (server/routes/settings.ts
// `/api/settings/personal`, `/api/speech/prefs`, `/api/profile-picture`).

/// Settings › Profile › Profile picture (a shared server only: the person's picture everyone sees next to their tasks).
/// One row that opens a menu (the way iOS's own Settings offers a few actions on one row), never loose text buttons side
/// by side: the row says where the picture comes from ("From GitHub", the web's `pictureSource` in web/Settings.tsx),
/// the menu holds Choose a picture… and Use your GitHub picture.
struct ProfilePictureRow: View {
    @EnvironmentObject var store: Store
    @State private var pic: ProfilePictureState?
    @State private var picked: PhotosPickerItem?
    @State private var choosing = false
    @State private var busy = false
    /// The result or the error, for the page's footer.
    var report: (String?) -> Void

    var body: some View {
        Menu {
            Button { choosing = true } label: { Label(tr("Choose a picture…"), systemImage: "photo.on.rectangle") }
            if pic?.sso == true && pic?.mode != "sso" {
                Button { Task { await save(sso: true) } } label: { Label(Self.useSignIn(pic), systemImage: "person.crop.circle") }
            }
        } label: {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(tr(SettingsTree.Profile.picture)).foregroundStyle(.primary)
                    if let pic { Text(Self.source(pic)).font(.footnote).foregroundStyle(.secondary) }
                }
                Spacer(minLength: 8)
                if let id = store.me?.person, let p = store.people[id] { PersonAvatar(person: p, size: 32) }
                Image(systemName: "chevron.up.chevron.down").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
            }
            .contentShape(Rectangle())
        }
        .disabled(busy || pic == nil)
        .photosPicker(isPresented: $choosing, selection: $picked, matching: .images)
        .task { pic = try? await store.api?.profilePicture() }
        .onChange(of: picked) { _, item in
            guard let item else { return }
            picked = nil
            Task { await upload(item) }
        }
    }

    /// The line under the row's name: where the picture shown comes from.
    static func source(_ pic: ProfilePictureState) -> String {
        switch pic.mode {
        case "upload": return tr("Your own picture")
        case "sso": return pic.from.map { tr("From {provider}", ["provider": $0]) } ?? tr("From your sign-in account")
        default: return tr("Your initial")
        }
    }

    /// The menu item that goes back to the sign-in account's picture, named after its provider (GitHub, Google).
    static func useSignIn(_ pic: ProfilePictureState?) -> String {
        pic?.from.map { tr("Use your {provider} picture", ["provider": $0]) } ?? tr("Use sign-in picture")
    }

    private func upload(_ item: PhotosPickerItem) async {
        guard let data = try? await item.loadTransferable(type: Data.self), let image = UIImage(data: data), let jpeg = Self.square(image).jpegData(compressionQuality: 0.85) else {
            report(tr("Not a picture"))
            return
        }
        await save(jpeg: jpeg)
    }

    private func save(jpeg: Data? = nil, sso: Bool = false) async {
        guard let api = store.api else { return }
        busy = true
        defer { busy = false }
        do {
            pic = try await api.setProfilePicture(jpeg: jpeg, sso: sso)
            report(sso ? (pic?.from.map { tr("Using your {provider} picture", ["provider": $0]) } ?? tr("Using the picture of your sign-in account")) : tr("Profile picture saved"))
            await store.loadMe() // the people list brings the new picture's address
        } catch {
            report(error.localizedDescription)
        }
    }

    /// The middle square of the picture at 512 pixels (the web crops the same way).
    private static func square(_ image: UIImage) -> UIImage {
        let side = min(image.size.width, image.size.height)
        let target: CGFloat = min(512, side)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: CGSize(width: target, height: target), format: format).image { _ in
            let f = target / side
            image.draw(in: CGRect(x: (target - image.size.width * f) / 2, y: (target - image.size.height * f) / 2, width: image.size.width * f, height: image.size.height * f))
        }
    }
}

/// Settings › Sessions › New tasks › Default folder: where a new task with the Automatic folder starts when its
/// message names no project. One of the person's folders, any path typed, or none (their projects folder). The page
/// searches the folders or takes a typed path, like the web's FolderPicker (web/NewSession.tsx).
struct DefaultFolderRow: View {
    let value: String?
    let pick: (String?) -> Void

    var body: some View {
        NavigationLink {
            FolderSearchView(current: value, pick: pick)
        } label: {
            LabeledContent(tr(SettingsTree.Behavior.defaultFolder)) {
                Text(value.map(Self.name) ?? tr("No default folder")).foregroundStyle(.secondary)
            }
        }
    }

    static func name(_ path: String) -> String {
        let n = (path as NSString).lastPathComponent
        return n.isEmpty ? path : n
    }
}

/// The rows of the folder search (web FolderPicker): a typed path (starts with ~ or /) first, then the folders whose
/// path has the search text, recent ones before the repositories.
enum FolderSearch {
    struct Row: Equatable { var path: String; var recent: Bool; var typed: Bool }
    static func rows(_ folders: [Folder], _ q: String) -> [Row] {
        let t = q.trimmingCharacters(in: .whitespaces)
        let match = SearchMatch.rank(folders, q) { [DefaultFolderRow.name($0.path), $0.path] }
            .map { Row(path: $0.path, recent: $0.recent, typed: false) }
        let typed = (t.hasPrefix("~") || t.hasPrefix("/")) && !folders.contains { $0.path == t } ? [Row(path: t, recent: false, typed: true)] : []
        return typed + match.filter(\.recent) + match.filter { !$0.recent }
    }
}

struct FolderSearchView: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    let current: String?
    let pick: (String?) -> Void
    @State private var folders: [Folder] = []
    @State private var loaded = false
    @State private var q = ""

    var body: some View {
        let rows = FolderSearch.rows(folders, q)
        List {
            if q.isEmpty {
                row(tr("No default folder"), nil, on: current == nil)
            }
            if let t = rows.first(where: \.typed) {
                row(tr("Use {path}", ["path": t.path]), t.path, on: false)
            }
            let recent = rows.filter { $0.recent && !$0.typed }
            if !recent.isEmpty {
                Section(tr("Recent")) { ForEach(recent, id: \.path) { f in row(DefaultFolderRow.name(f.path), f.path, on: f.path == current, sub: f.path) } }
            }
            let repos = rows.filter { !$0.recent && !$0.typed }
            if !repos.isEmpty {
                Section(tr("Repositories")) { ForEach(repos, id: \.path) { f in row(DefaultFolderRow.name(f.path), f.path, on: f.path == current, sub: f.path) } }
            }
            if !loaded { Section { SkeletonRows(count: 4, trailing: .toggle) } }
            else if rows.isEmpty && !SearchMatch.terms(q).isEmpty {
                SearchEmptyView(query: q, things: tr("folders")) { q = "" }
            }
        }
        .pinnedSearch($q, prompt: tr("Search folders, or type a path"))
        .navigationTitle(tr(SettingsTree.Behavior.defaultFolder))
        .navigationBarTitleDisplayMode(.inline)
        .task { folders = (try? await store.api?.folders()) ?? []; loaded = true }
    }

    private func row(_ title: String, _ path: String?, on: Bool, sub: String? = nil) -> some View {
        Button {
            pick(path)
            dismiss()
        } label: {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(title, highlighting: q).foregroundStyle(.primary)
                    if let sub { Text(sub, highlighting: q).font(.caption).foregroundStyle(.secondary).lineLimit(1).truncationMode(.head) }
                }
                Spacer()
                if on { Image(systemName: "checkmark").foregroundStyle(Palette.live) }
            }
        }
    }
}

/// Settings › Voice › Test dictation: record a few words and see the text Taskdesk makes of them, with the same
/// engine and clean-up a dictation in a message uses, and the details the web shows: the text before the clean-up,
/// the engine, the language and how long each part took (POST /api/speech/test; on this phone's Apple speech to text
/// the phone measures it itself).
struct DictationTestRow: View {
    @EnvironmentObject var store: Store
    @StateObject private var dictation = Dictation()
    /// The clean-up is on (Settings › Voice › Advanced): the text before it is worth showing.
    var cleanup = true
    @State private var result: SpeechTestResult?
    @State private var working = false
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            LabeledContent(tr(SettingsTree.Voice.test)) {
                if dictation.state == .recording {
                    Button(tr("Stop")) { Task { await stop() } }
                        .buttonStyle(.borderless)
                } else {
                    Button { result = nil; error = nil; Task { await dictation.start() } } label: { Label(tr("Record"), systemImage: "mic") }
                        .buttonStyle(.borderless)
                        .disabled(dictation.busy || working || store.api == nil)
                }
            }
            if dictation.state == .recording {
                Text(dictation.live.isEmpty ? tr("Speak now, then press Stop.") : dictation.live).font(.footnote).foregroundStyle(.secondary)
            } else if dictation.busy || working {
                ShimmerText(tr("Transcribing…"), font: .footnote)
            } else if case .failed(let message) = dictation.state {
                Text(message).font(.footnote).foregroundStyle(Palette.danger)
            } else if let error {
                Text(error).font(.footnote).foregroundStyle(Palette.danger)
            } else if let r = result {
                Text(r.text.isEmpty ? (r.raw.isEmpty ? tr("(no text)") : r.raw) : r.text).font(.callout).textSelection(.enabled)
                if cleanup && !r.raw.isEmpty && r.text.trimmingCharacters(in: .whitespacesAndNewlines) != r.raw.trimmingCharacters(in: .whitespacesAndNewlines) {
                    Text(tr("Before the clean-up:") + " " + r.raw).font(.footnote).foregroundStyle(.secondary).textSelection(.enabled)
                }
                Text(Self.meta(r, cleanup: cleanup)).font(.caption).foregroundStyle(.secondary)
            }
        }
        .onDisappear { dictation.cancel() }
    }

    /// "Gemini · de · 1.2 s to text · 0.4 s clean-up", as the web's.
    static func meta(_ r: SpeechTestResult, cleanup: Bool) -> String {
        let secs = { (ms: Double) in String(format: "%.1f s", ms / 1000) }
        return [r.engine, r.language ?? "", tr("{s} to text", ["s": secs(r.ms)]), cleanup && !r.raw.isEmpty ? tr("{s} clean-up", ["s": secs(r.cleanupMs)]) : ""].filter { !$0.isEmpty }.joined(separator: " · ")
    }

    private func stop() async {
        guard let api = store.api else { return }
        // This phone's Apple speech to text: the same path as a dictation, timed here.
        if SpeechToText.onDevice {
            guard let text = await dictation.finish(api: api) else {
                if case .failed = dictation.state {} else { error = tr("Nothing heard. Speak a little louder or check the microphone.") }
                return
            }
            result = SpeechTestResult(raw: dictation.lastRaw, text: text, ms: dictation.lastToTextMs, cleanupMs: dictation.lastCleanupMs, engine: VoiceSpeech.apple, language: nil)
            return
        }
        guard let file = dictation.finishRecording() else {
            error = tr("Nothing heard. Speak a little louder or check the microphone.")
            return
        }
        working = true
        defer {
            working = false
            try? FileManager.default.removeItem(at: file)
        }
        guard let wav = try? Data(contentsOf: file) else { return }
        do {
            result = try await api.speechTest(wav: wav)
        } catch APIError.http(let code, _) where code == 403 || code == 404 {
            // A server before the phone's test: the text alone, as a dictation makes it.
            do {
                let started = Date()
                let raw = try await api.dictate(wav: wav)
                let ms = Date().timeIntervalSince(started) * 1000
                let t = Date()
                let text = raw.isEmpty ? "" : ((try? await api.cleanup(raw)) ?? raw)
                result = SpeechTestResult(raw: raw, text: text, ms: ms, cleanupMs: Date().timeIntervalSince(t) * 1000, engine: "", language: nil)
            } catch {
                self.error = error.localizedDescription
            }
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// Settings › Voice › Languages: the languages you speak. None picked: only the app's language. One: always
/// transcribed as that language. Several: the engine detects which of them you speak. Adding one searches every
/// language the speech engines know (LanguageAdd, the web's search).
struct DictationLanguagesView: View {
    @EnvironmentObject var store: Store
    let appLanguage: String
    /// The languages to offer (VoiceSpeech.offered: the common ones and every local model's).
    var offered: [String] = LanguageAdd.common
    @Binding var languages: [String]
    @State private var error: String?
    @State private var query = ""
    private var mine: [String] { languages.isEmpty ? [appLanguage] : languages }

    static func name(_ code: String) -> String { Locale(identifier: L10n.shared.lang.rawValue).localizedString(forLanguageCode: code) ?? code }
    static func summary(_ languages: [String], app: String) -> String { (languages.isEmpty ? [app] : languages).map(name).joined(separator: ", ") }

    private var rows: [LanguageAdd.Row] {
        (offered + mine.filter { !offered.contains($0) }).map { LanguageAdd.Row(code: $0, name: Self.name($0), native: LanguageAdd.native($0)) }
    }

    var body: some View {
        let searching = !SearchMatch.terms(query).isEmpty
        let found = LanguageAdd.list(searching ? rows : rows.filter { !mine.contains($0.code) }, query, suggested: LanguageAdd.suggest(offered, device: Locale.preferredLanguages))
        Form {
            if !searching {
                Section {
                    ForEach(mine, id: \.self) { code in
                        HStack {
                            Text(Self.name(code))
                            Spacer()
                            if mine.count > 1 {
                                Button { Task { await set(mine.filter { $0 != code }) } } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary) }
                                    .buttonStyle(.borderless)
                                    .accessibilityLabel(tr("Remove {name}", ["name": Self.name(code)]))
                            }
                        }
                    }
                } footer: {
                    Text(error ?? (mine.count == 1
                        ? tr("Always transcribed as {lang}. Add a language if you also speak another one.", ["lang": Self.name(mine[0])])
                        : tr("Taskdesk detects which of these languages you speak.")))
                }
            }
            if !found.suggested.isEmpty {
                Section { ForEach(found.suggested) { languageRow($0) } } header: { Text(tr("Suggested")) }
            }
            Section {
                ForEach(found.rest) { languageRow($0) }
                if found.rest.isEmpty && found.suggested.isEmpty {
                    if searching { SearchEmptyView(query: query, things: tr("languages")) { query = "" } }
                    else { Text(tr("No languages to add.")).foregroundStyle(.secondary) }
                }
            } header: { Text(searching ? tr("Add a language") : tr("All languages")) }
        }
        .pinnedSearch($query, prompt: tr("Search languages"))
        .navigationTitle(tr(SettingsTree.Voice.languages))
        .navigationBarTitleDisplayMode(.inline)
    }

    /// A language to add, or one that is already yours (found by the search too, shown as Added).
    @ViewBuilder private func languageRow(_ r: LanguageAdd.Row) -> some View {
        let added = mine.contains(r.code)
        Button {
            guard !added else { return }
            query = ""
            Task { await set(mine + [r.code]) }
        } label: {
            HStack {
                Text(r.name, highlighting: query).foregroundStyle(Palette.ink)
                Spacer()
                if added {
                    Label(tr("Added"), systemImage: "checkmark").font(.footnote).foregroundStyle(.secondary)
                } else if !r.native.isEmpty && r.native.lowercased() != r.name.lowercased() {
                    Text(r.native, highlighting: query).font(.footnote).foregroundStyle(.secondary)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(added)
    }

    /// `record`: offer Undo in the toast, as the web's voice settings (VoiceSettings.tsx), not for the Undo itself.
    private func set(_ next: [String], record: Bool = true) async {
        guard let api = store.api else { return }
        let before = languages
        let value = next.count == 1 && next[0] == appLanguage ? [] : next
        languages = value
        error = nil
        do {
            languages = try await api.saveDictationPrefs(["languages": value, "language": "auto"]).languages
            await LiveText.shared.refreshLanguages(api)
            if record { store.show(tr("Changed the voice settings"), undo: { Task { await set(before, record: false) } }, reopen: nil) }
        } catch {
            languages = before
            self.error = error.localizedDescription
        }
    }
}

/// Settings › Voice › Your dictionary: names and terms to spell your way; words you correct after dictating are added too.
struct DictionarySection: View {
    @EnvironmentObject var store: Store
    @Binding var words: [SpeechWord]
    @State private var term = ""
    @State private var error: String?

    var body: some View {
        Section {
            ForEach(words) { w in
                HStack {
                    Text(w.term)
                    if w.learned == true { Text(tr("Learned from a correction")).font(.caption).foregroundStyle(.secondary) }
                }
            }
            .onDelete { at in
                let next = words.enumerated().filter { !at.contains($0.offset) }.map(\.element)
                Task { await save(next) }
            }
            HStack {
                TextField(tr("Add a word or name"), text: $term).submitLabel(.done).onSubmit { add() }
                Button(tr("Add")) { add() }.buttonStyle(.borderless).disabled(term.trimmingCharacters(in: .whitespaces).isEmpty)
            }
        } header: { Text(tr(SettingsTree.Voice.dictionary)) } footer: {
            Text(error ?? tr("Names and terms to spell your way; words you correct after dictating are added automatically."))
        }
    }

    private func add() {
        let t = term.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty else { return }
        term = ""
        let existing = words.first { $0.term.lowercased() == t.lowercased() }
        let rest = words.filter { $0.term.lowercased() != t.lowercased() }
        Task { await save(rest + [SpeechWord(term: t, aliases: existing?.aliases ?? [], learned: nil)]) }
    }

    private func save(_ next: [SpeechWord], record: Bool = true) async {
        guard let api = store.api else { return }
        let before = words
        words = next
        error = nil
        do {
            words = try await api.saveDictationPrefs(["words": next.map(\.json)]).words
            if record { store.show(tr("Changed the voice settings"), undo: { Task { await save(before, record: false) } }, reopen: nil) }
        } catch {
            words = before
            self.error = error.localizedDescription
        }
    }
}

/// Settings › Voice › Your snippets: say the cue while dictating and its text goes in instead.
struct SnippetsSection: View {
    @EnvironmentObject var store: Store
    @Binding var snippets: [SpeechSnippet]
    @State private var cue = ""
    @State private var text = ""
    @State private var error: String?

    private var cueClean: String { cue.split(whereSeparator: \.isWhitespace).joined(separator: " ") }
    private var canAdd: Bool { cueClean.count >= 2 && !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        Section {
            ForEach(snippets) { s in
                VStack(alignment: .leading, spacing: 2) {
                    Text(s.cue)
                    Text(s.text.count > 80 ? String(s.text.prefix(80)) + "…" : s.text).font(.footnote).foregroundStyle(.secondary)
                }
            }
            .onDelete { at in
                let next = snippets.enumerated().filter { !at.contains($0.offset) }.map(\.element)
                Task { await save(next) }
            }
            TextField(tr("Cue, e.g. my calendar link"), text: $cue)
            TextField(tr("Text"), text: $text)
            Button(tr("Add")) { add() }.disabled(!canAdd)
        } header: { Text(tr(SettingsTree.Voice.snippets)) } footer: {
            Text(error ?? tr("Say the cue while dictating and its text goes in instead; a dictation of only the cue becomes the whole text."))
        }
    }

    private func add() {
        let c = cueClean
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard canAdd else { return }
        cue = ""
        text = ""
        let next = (snippets.filter { $0.cue.lowercased() != c.lowercased() } + [SpeechSnippet(cue: c, text: t)]).sorted { $0.cue.localizedCompare($1.cue) == .orderedAscending }
        Task { await save(next) }
    }

    private func save(_ next: [SpeechSnippet], record: Bool = true) async {
        guard let api = store.api else { return }
        let before = snippets
        snippets = next
        error = nil
        do {
            snippets = try await api.saveDictationPrefs(["snippets": next.map(\.json)]).snippets
            if record { store.show(tr("Changed the voice settings"), undo: { Task { await save(before, record: false) } }, reopen: nil) }
        } catch {
            snippets = before
            self.error = error.localizedDescription
        }
    }
}
