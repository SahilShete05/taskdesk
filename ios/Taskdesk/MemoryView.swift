import SwiftUI

/// Settings › Memory, as the web's (web/Memory.tsx): the person's Taskdesk memory (server/memory.ts, docs/memory.md),
/// one store every model shares. The mode, the notes with search, each note to read, edit or forget (to the trash, with
/// Undo), the trash, and the import of Claude Code's own memory. The same calls as the web; the mode through
/// /api/settings/personal.

struct MemoryNoteMeta: Decodable, Equatable, Identifiable {
    var name: String
    var description: String
    var type: String?
    var updated: String?
    var source: String?
    var project: String?
    var mtimeMs: Double
    var bytes: Int
    var id: String { name }
}
struct MemoryNote: Decodable, Equatable {
    var name: String
    var description: String
    var type: String?
    var source: String?
    var project: String?
    var body: String
}
struct MemoryState: Decodable, Equatable {
    struct Lint: Decodable, Equatable {
        struct Pair: Decodable, Equatable { var a: String; var b: String }
        struct Gone: Decodable, Equatable { var name: String; var path: String }
        var notes: Int
        var bytes: Int
        var indexBytes: Int
        var indexOver: Bool
        var duplicates: [Pair]
        var tooLong: [String]
        var gonePaths: [Gone]
        var secrets: [String]?
    }
    struct Trashed: Decodable, Equatable { var name: String; var at: Double }
    var mode: String
    var setting: String
    var dir: String
    var notes: [MemoryNoteMeta]
    var lint: Lint
    var trash: [Trashed]
}
private struct MemorySaved: Decodable { var name: String }
private struct MemoryImported: Decodable { var imported: [String]; var updated: [String] }

extension API {
    private func memPath(_ name: String) -> String {
        "/api/memory/notes/" + (name.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(CharacterSet(charactersIn: "/"))) ?? name)
    }
    func memory() async throws -> MemoryState { try JSONDecoder().decode(MemoryState.self, from: await send("/api/memory", timeout: 20)) }
    func memoryNote(_ name: String) async throws -> MemoryNote { try JSONDecoder().decode(MemoryNote.self, from: await send(memPath(name), timeout: 20)) }
    /// `new`: save even though a note is nearly the same.
    func saveMemoryNote(name: String?, type: String, description: String, body: String, new: Bool) async throws -> String {
        var b: [String: Any] = ["type": type, "description": description, "body": body]
        if let name { b["name"] = name }
        if new { b["new"] = true }
        return try JSONDecoder().decode(MemorySaved.self, from: await send("/api/memory/notes", method: "POST", body: b, timeout: 20)).name
    }
    func forgetMemoryNote(_ name: String) async throws { _ = try await send(memPath(name), method: "DELETE", timeout: 20) }
    func restoreMemoryNote(_ name: String) async throws { _ = try await send(memPath(name) + "/restore", method: "POST", body: [:], timeout: 20) }
    /// The number of notes imported or updated.
    func importMemory() async throws -> Int {
        let r = try JSONDecoder().decode(MemoryImported.self, from: await send("/api/memory/import", method: "POST", body: [:], timeout: 60))
        return r.imported.count + r.updated.count
    }
}

enum MemoryWords {
    static let modes: [(id: String, label: String, tip: String)] = [
        ("taskdesk", "Taskdesk memory", "One memory for every model: Claude Code, Codex, Antigravity and local models read and write the same notes, also after a switch"), // i18n-ignore: tr() where shown
        ("native", "Each model its own", "Each agent keeps its own memory, if it has one; Taskdesk adds none"), // i18n-ignore: tr() where shown
        ("off", "Off", "No memory: agents start every chat without notes"), // i18n-ignore: tr() where shown
    ]
    static let types = ["user", "feedback", "project", "reference"] // i18n-ignore: ids, tr() where shown
    static func typeTip(_ t: String?) -> String {
        switch t {
        case "user": return tr("Who you are: role, preferences")
        case "feedback": return tr("How agents should work, with the why")
        case "project": return tr("Ongoing work, goals, decisions")
        case "reference": return tr("Where something is: a URL, a dashboard, a ticket")
        default: return tr("No type")
        }
    }
    static func kb(_ b: Int) -> String { b < 1024 ? "\(b) B" : String(format: b < 10240 ? "%.1f KB" : "%.0f KB", Double(b) / 1024) }
    /// The type filter shows from this many notes on, as on the web (web/Memory.tsx NOTES_PAGE).
    static let filterFrom = 12
    /// The notes that match every search word (in name, description or type) and the type filter ("all" or a type),
    /// newest first (web filterNotes).
    static func filter(_ notes: [MemoryNoteMeta], _ q: String, type: String = "all") -> [MemoryNoteMeta] {
        let words = q.lowercased().split(whereSeparator: \.isWhitespace).map(String.init)
        return notes.filter { n in
            guard type == "all" || n.type == type else { return false }
            let hay = "\(n.name) \(n.description) \(n.type ?? "")".lowercased()
            return words.allSatisfy { hay.contains($0) }
        }.sorted { $0.mtimeMs > $1.mtimeMs }
    }
}

struct MemoryView: View {
    @EnvironmentObject var store: Store
    @State private var state: MemoryState?
    @State private var error: String?
    @State private var q = ""
    @State private var type = "all"
    @State private var adding = false
    @State private var busy = false
    @State private var gone: String?
    private typealias M = SettingsTree.Memory

    var body: some View {
        Form {
            if let state {
                let shown = MemoryWords.filter(state.notes, q, type: type)
                Section {
                    Picker(tr(M.how), selection: Binding(get: { state.setting }, set: { m in Task { await setMode(m) } })) {
                        ForEach(MemoryWords.modes, id: \.id) { m in Text(tr(m.label)).tag(m.id) }
                    }
                    if state.mode != state.setting {
                        LabeledContent(tr("This server")) {
                            Text(tr("An admin set it to “{mode}” for everyone", ["mode": tr(MemoryWords.modes.first { $0.id == state.mode }?.label ?? "")])).foregroundStyle(.secondary)
                        }
                    }
                } footer: {
                    Text(tr(MemoryWords.modes.first { $0.id == state.setting }?.tip ?? "") + ". " + tr("Taskdesk memory: one store in your home folder (~/.taskdesk/memory) that every model reads and writes through Taskdesk."))
                }
                if adding {
                    Section(tr(M.newNote)) {
                        MemoryNoteEditor(note: nil, onCancel: { adding = false }) { name in
                            adding = false
                            store.show(tr("Saved \"{name}\".", ["name": name]), undo: nil, reopen: nil)
                            Task { await load() }
                        }
                    }
                } else {
                    Section(tr(M.newNote)) {
                        Button(tr("Add note")) { adding = true }
                    }
                }
                Section {
                    TextField(tr("Search notes"), text: $q).textInputAutocapitalization(.never).autocorrectionDisabled()
                    // The type filter (web mem-filter): All and each type that has notes, with its count.
                    if state.notes.count > MemoryWords.filterFrom {
                        Picker(tr("Type"), selection: $type) {
                            Text("\(tr("All")) (\(state.notes.count))").tag("all")
                            ForEach(MemoryWords.types.filter { t in state.notes.contains { $0.type == t } }, id: \.self) { t in
                                Text("\(tr(t).capitalized) (\(state.notes.filter { $0.type == t }.count))").tag(t) // i18n-ignore: tr() inside
                            }
                        }
                    }
                    if let gone {
                        HStack {
                            Text(tr("Forgot “{name}”.", ["name": gone]))
                            Spacer()
                            Button(tr("Undo")) { Task { await restore(gone) } }
                        }
                    }
                    if shown.isEmpty {
                        Text(state.notes.isEmpty ? tr("No notes yet. Agents save what you tell them to remember, and the nightly run adds what the day taught.") : tr("No note matches.")).foregroundStyle(.secondary)
                    }
                    ForEach(shown) { n in
                        NavigationLink {
                            MemoryNoteView(meta: n, onChange: { Task { await load() } }, onForget: { name in
                                gone = name
                                Task { await load() }
                            })
                        } label: {
                            VStack(alignment: .leading, spacing: 2) {
                                HStack(spacing: 6) {
                                    Badge(tr(n.type ?? "note"), size: .sm).accessibilityHint(MemoryWords.typeTip(n.type))
                                    Text(n.name).font(.subheadline.weight(.medium)).lineLimit(1)
                                }
                                Text(n.description).font(.caption).foregroundStyle(.secondary).lineLimit(2)
                            }
                        }
                    }
                } header: {
                    Text(q.isEmpty && type == "all" ? tr(M.notes) : tr("Notes · {n} of {total}", ["n": shown.count, "total": state.notes.count]))
                } footer: {
                    Text("\(state.lint.notes) · \(MemoryWords.kb(state.lint.bytes)) · " + tr("index {size}", ["size": MemoryWords.kb(state.lint.indexBytes)]) + " · \(state.dir)")
                }
                Section {
                    HStack {
                        Text(tr(M.importClaude))
                        Spacer()
                        Button(busy ? tr("Importing…") : tr("Import")) { Task { await importNow() } }.disabled(busy)
                    }
                    let issues = cleanUp(state.lint)
                    if !issues.isEmpty {
                        LabeledContent(tr(M.cleanUp)) { Text(issues.joined(separator: " · ")).foregroundStyle(.orange).multilineTextAlignment(.trailing) }
                    }
                    if !state.trash.isEmpty {
                        Text(tr(M.trash)).font(.subheadline.weight(.semibold))
                        ForEach(state.trash.prefix(8).filter { t in !state.notes.contains { $0.name == t.name } }, id: \.name) { t in
                            HStack {
                                VStack(alignment: .leading) {
                                    Text(t.name).font(.subheadline)
                                    Text(Date(timeIntervalSince1970: t.at / 1000).formatted(date: .abbreviated, time: .omitted)).font(.caption).foregroundStyle(.secondary)
                                }
                                Spacer()
                                Button(tr("Restore")) { Task { await restore(t.name) } }
                            }
                        }
                    }
                } header: { Text(tr(M.advanced)) } footer: {
                    Text(tr("Bring in what Claude Code, Codex and Antigravity kept in their own memories (also runs every 6 hours)") + (state.trash.isEmpty ? "" : ". " + tr("Forgotten notes: bring one back with Restore. The trash keeps the last 200 for 180 days.")))
                }
            } else if error == nil {
                Section { SkeletonRows(count: 3, trailing: .chevron) }
            }
            if let error { Section { Text(error).foregroundStyle(.red) } }
        }
        .navigationTitle(tr(SettingsTree.entry("memory").key))
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
        .refreshable { await load() }
    }

    private func cleanUp(_ l: MemoryState.Lint) -> [String] {
        var out: [String] = []
        if !l.duplicates.isEmpty { out.append(l.duplicates.count == 1 ? tr("{n} pair that look like duplicates", ["n": 1]) : tr("{n} pairs that look like duplicates", ["n": l.duplicates.count])) }
        if !l.tooLong.isEmpty { out.append(tr("{n} too long", ["n": l.tooLong.count])) }
        if !l.gonePaths.isEmpty { out.append(tr("{n} with a path that is gone", ["n": l.gonePaths.count])) }
        if let s = l.secrets, !s.isEmpty { out.append(tr("{n} with a secret", ["n": s.count])) }
        if l.indexOver { out.append(tr("the index is over 4 KB")) }
        return out
    }

    private func load() async {
        guard let api = store.api else { return }
        do {
            state = try await api.memory()
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func setMode(_ m: String) async {
        guard let api = store.api else { return }
        do {
            _ = try await api.setPersonal("memory", m)
            await load()
            store.show(m == "taskdesk" ? tr("Every model now shares one memory, from its next turn.") : m == "native" ? tr("Each model keeps its own memory from its next turn.") : tr("Memory is off from the next turn."), undo: nil, reopen: nil)
        } catch {
            store.show(error.localizedDescription, undo: nil, reopen: nil, icon: "exclamationmark.circle")
        }
    }

    private func importNow() async {
        guard let api = store.api else { return }
        busy = true
        defer { busy = false }
        do {
            let n = try await api.importMemory()
            store.show(n == 0 ? tr("Nothing new in the models' own memories.") : n == 1 ? tr("{n} note imported from the models' own memories.", ["n": n]) : tr("{n} notes imported from the models' own memories.", ["n": n]), undo: nil, reopen: nil)
            await load()
        } catch {
            store.show(error.localizedDescription, undo: nil, reopen: nil, icon: "exclamationmark.circle")
        }
    }

    private func restore(_ name: String) async {
        guard let api = store.api else { return }
        do {
            try await api.restoreMemoryNote(name)
            if gone == name { gone = nil }
            await load()
            store.show(tr("\"{name}\" is back.", ["name": name]), undo: nil, reopen: nil)
        } catch {
            store.show(error.localizedDescription, undo: nil, reopen: nil, icon: "exclamationmark.circle")
        }
    }
}

/// One note: its text, where it came from, Edit and Forget (the web's expanded row).
private struct MemoryNoteView: View {
    let meta: MemoryNoteMeta
    let onChange: () -> Void
    let onForget: (String) -> Void
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    @State private var note: MemoryNote?
    @State private var error: String?
    @State private var editing = false

    var body: some View {
        Form {
            if let note {
                if editing {
                    Section {
                        MemoryNoteEditor(note: note, onCancel: { editing = false }) { _ in
                            editing = false
                            store.show(tr("Saved \"{name}\".", ["name": note.name]), undo: nil, reopen: nil)
                            onChange()
                            Task { await load() }
                        }
                    }
                } else {
                    Section {
                        Text(note.description).font(.subheadline.weight(.medium))
                        Text((try? AttributedString(markdown: note.body, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(note.body))
                            .font(.callout).textSelection(.enabled)
                    } header: {
                        Text(tr(note.type ?? "note"))
                    } footer: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(MemoryWords.typeTip(note.type))
                            if let s = note.source { Text(tr("from {source}", ["source": s])) }
                            if let p = note.project { Text(tr("only in {project}", ["project": p])) }
                        }
                    }
                    Section {
                        Button(tr("Edit")) { editing = true }
                        Button(tr("Forget"), role: .destructive) { Task { await forget() } }
                    } footer: {
                        Text(tr("To the trash: Undo, or Restore below"))
                    }
                }
            } else if error == nil {
                Section { SkeletonRows(count: 3, trailing: .chevron) }
            }
            if let error { Section { Text(error).foregroundStyle(.red) } }
        }
        .navigationTitle(meta.name)
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
    }

    private func load() async {
        guard let api = store.api else { return }
        do {
            note = try await api.memoryNote(meta.name)
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func forget() async {
        guard let api = store.api else { return }
        do {
            try await api.forgetMemoryNote(meta.name)
            onForget(meta.name)
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// The editor of one note (new or existing): type, a one-line description, the text (web NoteEditor). A save the
/// server refuses as nearly the same as another note turns the button into Save anyway.
private struct MemoryNoteEditor: View {
    let note: MemoryNote?
    let onCancel: () -> Void
    let onSaved: (String) -> Void
    @EnvironmentObject var store: Store
    @State private var type = "user" // i18n-ignore: id
    @State private var description = ""
    @State private var text = ""
    @State private var err: String?
    @State private var similar = false
    @State private var started = false

    var body: some View {
        Group {
            Picker(tr("Type"), selection: $type) {
                ForEach(MemoryWords.types, id: \.self) { t in Text(tr(t)).tag(t) }
            }
            .pickerStyle(.segmented)
            Text(MemoryWords.typeTip(type)).font(.caption).foregroundStyle(.secondary)
            TextField(tr("One line: what it is and when it matters"), text: Binding(get: { description }, set: { description = String($0.prefix(200)) }), axis: .vertical)
                .accessibilityLabel(tr("Description"))
            TextField(type == "feedback" || type == "project" ? tr("The fact. Then a line **Why:** with the reason.") : tr("The fact, in plain words."), text: $text, axis: .vertical)
                .lineLimit(4...14).accessibilityLabel(tr("Text"))
            if let err { Text(err).foregroundStyle(.red).font(.caption) }
            HStack {
                Button(tr("Cancel"), action: onCancel).buttonStyle(.borderless)
                Spacer()
                Button(similar ? tr("Save anyway") : tr("Save")) { Task { await save() } }
                    .buttonStyle(.borderless)
                    .disabled(description.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
        }
        .onAppear {
            guard !started else { return }
            started = true
            if let note {
                type = MemoryWords.types.contains(note.type ?? "") ? note.type! : "user" // i18n-ignore: id
                description = note.description
                text = note.body
            }
        }
    }

    private func save() async {
        guard let api = store.api else { return }
        err = nil
        do {
            let name = try await api.saveMemoryNote(name: note?.name, type: type, description: description, body: text, new: similar)
            onSaved(name)
        } catch {
            let m = error.localizedDescription
            err = m
            if m.contains("nearly the same") { similar = true }
        }
    }
}
