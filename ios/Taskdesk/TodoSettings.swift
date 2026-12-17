import SwiftUI
import UniformTypeIdentifiers

/// Settings › To-dos, as the web's (web/TodoSettings.tsx, docs/todos.md "Settings"): how the To-dos tab looks (its style,
/// how long done ones stay), the groups, and the row into Import to-dos. Import to-dos is a page inside it (the spec's
/// `todo-import`): Linear, GitHub Issues and a CSV file (Jira, Asana, Trello, ClickUp, Notion …) as rows, each opening its
/// own page with what to pick, a preview and its last runs. A run brings the open issues into shared groups; run again,
/// it adds the new ones and follows what was closed or moved there (server/issueimport.ts). The same calls as the web
/// (server/routes/issues.ts); the blocks and rows are the spec's (SettingsTree.Todos, SettingsTree.TodoImport).

/// What one import did (server/issueimport.ts ImportResult).
struct TodoImportResult: Decodable, Equatable {
    var added: Int
    var updated: Int
    var skipped: Int?
    var groups: [String]
}
/// One run in the list of last runs: when, what was picked (teams, repositories, the file) and what came in.
struct TodoImportRun: Decodable, Equatable {
    var source: String?
    var at: Double
    var what: [String]?
    var added: Int
    var updated: Int
    var skipped: Int?
    var groups: [String]?
    var result: TodoImportResult { TodoImportResult(added: added, updated: updated, skipped: skipped, groups: groups ?? []) }
}
/// GET /api/issues/import: per source, the to-dos from it the person sees here and their last runs.
struct TodoImportStatus: Decodable, Equatable {
    struct Source: Decodable, Equatable { var all: Int; var open: Int; var runs: [TodoImportRun] }
    var linear: Source?
    var github: Source?
    var csv: Source?
    func of(_ id: String) -> Source? { id == "linear" ? linear : id == "github" ? github : id == "csv" ? csv : nil }
}
struct LinearTeamList: Decodable, Equatable {
    struct Team: Decodable, Equatable { var key: String; var name: String }
    var teams: [Team]
    var own: Bool?
}
struct GithubRepoList: Decodable, Equatable {
    struct Repo: Decodable, Equatable { var name: String; var `private`: Bool?; var open: Int? }
    var repos: [Repo]
}
/// What a CSV file would bring (web/api.ts CsvPreview): the columns found, the rows, the open ones and the first rows.
struct TodoCsvPreview: Decodable, Equatable {
    struct Sample: Decodable, Equatable { var key: String?; var text: String; var status: String }
    var columns: [String: String]
    var rows: Int
    var open: Int
    var groups: [String]
    var sample: [Sample]
}

extension API {
    /// Settings › To-dos › Groups: a new group, a change (name, colour, shared) and Remove (its to-dos stay, without a group).
    func addIssueGroup(_ body: [String: Any]) async throws -> IssueGroup {
        try JSONDecoder().decode(IssueGroup.self, from: await send("/api/issues/groups", method: "POST", body: body, timeout: 15))
    }
    func editIssueGroup(_ id: String, _ body: [String: Any]) async throws -> IssueGroup {
        try JSONDecoder().decode(IssueGroup.self, from: await send("/api/issues/groups/\(id)", method: "POST", body: body, timeout: 15))
    }
    func deleteIssueGroup(_ id: String) async throws { _ = try await send("/api/issues/groups/\(id)", method: "DELETE", timeout: 15) }
    /// Settings › To-dos › Import to-dos.
    func todoImportStatus() async throws -> TodoImportStatus { try JSONDecoder().decode(TodoImportStatus.self, from: await send("/api/issues/import", timeout: 15)) }
    func linearTeams() async throws -> LinearTeamList { try JSONDecoder().decode(LinearTeamList.self, from: await send("/api/issues/import/linear", timeout: 30)) }
    func importLinear(_ teams: [String]) async throws -> TodoImportResult {
        try JSONDecoder().decode(TodoImportResult.self, from: await send("/api/issues/import/linear", method: "POST", body: ["teams": teams], timeout: 180))
    }
    func githubRepos() async throws -> GithubRepoList { try JSONDecoder().decode(GithubRepoList.self, from: await send("/api/issues/import/github", timeout: 30)) }
    func importGithub(_ repos: [String]) async throws -> TodoImportResult {
        try JSONDecoder().decode(TodoImportResult.self, from: await send("/api/issues/import/github", method: "POST", body: ["repos": repos], timeout: 180))
    }
    func previewCsv(_ csv: String, name: String) async throws -> TodoCsvPreview {
        try JSONDecoder().decode(TodoCsvPreview.self, from: await send("/api/issues/import/csv", method: "POST", body: ["csv": csv, "name": name, "preview": true], timeout: 60))
    }
    func importCsv(_ csv: String, name: String) async throws -> TodoImportResult {
        try JSONDecoder().decode(TodoImportResult.self, from: await send("/api/issues/import/csv", method: "POST", body: ["csv": csv, "name": name], timeout: 120))
    }
}

/// The words of the pages, as the web's (web/TodoSettings.tsx SOURCES, importText, runLine, stateLine).
enum TodoImportWords {
    /// The sources in the order the page lists them, with their one line.
    static let sources: [(id: String, label: String, about: String, icon: String)] = [
        ("linear", SettingsTree.TodoImport.linear, "With your own Linear API key", "logo-src-linear"), // i18n-ignore: tr() where shown
        ("github", SettingsTree.TodoImport.github, "With your GitHub login", "logo-src-github"), // i18n-ignore: tr() where shown
        ("csv", SettingsTree.TodoImport.csv, "Jira, Asana, Trello, ClickUp, Notion", "tablecells"), // i18n-ignore: tr() where shown
    ]
    /// A source's logo: Linear's and GitHub's own (Assets, from web/public/connectors), else an SF Symbol.
    @ViewBuilder static func icon(_ name: String) -> some View {
        if name.hasPrefix("logo-") { Image(name).resizable().scaledToFit().frame(width: 22, height: 22).foregroundStyle(Palette.ink) } else { Image(systemName: name) }
    }
    /// The web's group colours (web/todos.ts GROUP_COLORS).
    static let colors = ["#2563eb", "#16a34a", "#d97706", "#9333ea", "#dc2626", "#0891b2", "#db2777", "#65a30d"] // i18n-ignore: colours

    /// What one run did, in one line (the toast).
    static func text(from: String, _ r: TodoImportResult) -> String {
        let into = r.groups.isEmpty ? "" : tr(" into {groups}", ["groups": r.groups.joined(separator: ", ")])
        var parts: [String] = []
        if r.added > 0 { parts.append(tr(r.added == 1 ? "{n} new to-do" : "{n} new to-dos", ["n": r.added])) }
        if r.updated > 0 { parts.append(tr(r.updated == 1 ? "{n} took the status from {from}" : "{n} took their status from {from}", ["n": r.updated, "from": from])) }
        if parts.isEmpty { return tr("Nothing new from {from}: everything open there is here already.", ["from": from]) }
        return tr("Imported from {from}{into}: {what}.", ["from": from, "into": into, "what": parts.joined(separator: ", ")])
    }

    /// A run in the list of last runs: what came in.
    static func runLine(_ r: TodoImportRun) -> String {
        var what: [String] = []
        if r.added > 0 { what.append(tr(r.added == 1 ? "{n} new to-do" : "{n} new to-dos", ["n": r.added])) }
        if r.updated > 0 { what.append(tr(r.updated == 1 ? "{n} status changed" : "{n} statuses changed", ["n": r.updated])) }
        return what.isEmpty ? tr("Nothing new") : what.joined(separator: ", ")
    }

    /// A source's state in one line: how many of its to-dos are here and when it last ran, else its about text.
    static func stateLine(_ s: TodoImportStatus.Source?, about: String) -> String {
        guard let s, s.all > 0 || !s.runs.isEmpty else { return tr(about) }
        let n = tr(s.open == 1 ? "{n} open to-do" : "{n} open to-dos", ["n": s.open])
        guard let last = s.runs.first else { return n }
        return "\(n) · \(tr("last run {when}", ["when": SecretWords.ago(last.at)]))"
    }

    /// The names of the fields the CSV preview lists, in the order people read them (web FIELD_NAMES).
    static let fields: [(id: String, name: String)] = [
        ("title", "Title"), ("id", "Key"), ("status", "Status"), ("priority", "Priority"), ("assignee", "Who does it"), // i18n-ignore: tr() where shown
        ("labels", "Labels"), ("due", "Due date"), ("group", "Group"), ("notes", "Notes"), ("completed", "Completed"), // i18n-ignore: tr() where shown
    ]
}

/// A group's colour dot.
private struct GroupDot: View {
    let hex: String
    var size: CGFloat = 10
    var body: some View { Circle().fill(Color(personHex: hex) ?? Palette.inkFaint).frame(width: size, height: size) }
}

// MARK: - Settings › To-dos

struct TodoSettingsView: View {
    @EnvironmentObject var store: Store
    @State private var personal: PersonalSettings?
    @State private var status: TodoImportStatus?
    @State private var error: String?
    @State private var adding = ""
    @State private var openGroup: IssueGroup?
    /// Settings › To-dos › Show in the sidebar: the To-dos tab on this device (SideHide.swift).
    @AppStorage(SideHide.key) private var hiddenSectionsRaw = ""
    /// `-demoTodoImport 1` (simulator shots): opens Import to-dos at once.
    @State private var showImport = UserDefaults.standard.bool(forKey: "demoTodoImport")
    private typealias T = SettingsTree.Todos

    private var isDemo: Bool { store.pairing?.isDemo == true }

    var body: some View {
        Form {
            if let error { Section { Text(error).foregroundStyle(.red).font(.subheadline) } }
            Section {
                Toggle(tr(T.showInSidebar), isOn: Binding(
                    get: { SideHide.isShown(SideHide.read(hiddenSectionsRaw), .todos) },
                    set: { on in hiddenSectionsRaw = SideHide.encode(SideHide.set(SideHide.read(hiddenSectionsRaw), .todos, hide: !on)) }))
                    .tint(Palette.live)
                if let p = personal {
                    if let style = p.todoStyle {
                        Picker(tr(T.todoStyle), selection: Binding(get: { IssueRules.simpleStyle(style) ? "simple" : "advanced" }, set: { v in Task { await save("todoStyle", v) } })) {
                            Text(tr("Simple")).tag("simple")
                            Text(tr("Advanced")).tag("advanced")
                        }
                        .pickerStyle(.segmented)
                    }
                    if p.doneWindow != nil {
                        Picker(tr(T.showDone), selection: Binding(get: { IssueRules.doneWindow(p.doneWindow).id }, set: { v in Task { await save("doneWindow", v) } })) {
                            ForEach(IssueRules.doneWindows, id: \.id) { w in Text(tr(w.name)).tag(w.id) }
                        }
                    }
                } else {
                    Skeleton(width: 120, height: 11)
                }
            } header: { Text(tr(T.view)) } footer: {
                Text(tr("Simple: a plain checklist by due date. Advanced: like Linear, with a board, status, priority and tags. Your own setting, on all your devices"))
            }
            if let p = personal, p.agentTodos != nil {
                let mode = IssueRules.agentTodos(p.agentTodos)
                Section {
                    Picker(tr(T.agentTodos), selection: Binding(get: { mode.id }, set: { v in Task { await save("agentTodos", v) } })) {
                        ForEach(IssueRules.agentTodoModes, id: \.id) { m in Text(tr(m.name)).tag(m.id) }
                    }
                } header: { Text(tr(T.aiAgents)) } footer: {
                    Text(tr(mode.tip))
                }
            }
            groupsSection
            Section {
                NavigationLink { TodoImportView() } label: {
                    LabeledContent {
                        EmptyView()
                    } label: {
                        Text(tr(SettingsTree.entry("todo-import").key))
                        Text(importLine)
                    }
                }
            } header: { Text(tr(T.bringIn)) }
        }
        .navigationTitle(tr(SettingsTree.entry("todos").key))
        .navigationDestination(isPresented: $showImport) { TodoImportView() }
        .navigationBarTitleDisplayMode(.inline)
        .navigationDestination(item: $openGroup) { g in TodoGroupView(group: g) }
        .task {
            personal = try? await store.api?.personalSettings()
            if let p = personal, p != store.personal { store.personal = p }
            await store.loadIssues()
            if !isDemo { status = try? await store.api?.todoImportStatus() }
        }
    }

    /// The Import to-dos row's line: the sources, and how many of them brought to-dos in.
    private var importLine: String {
        let used = TodoImportWords.sources.filter { s in status?.of(s.id).map { $0.all > 0 || !$0.runs.isEmpty } == true }.count
        return used > 0 ? tr("Linear, GitHub Issues or a CSV file · {n} in use", ["n": used]) : tr("Linear, GitHub Issues or a CSV file")
    }

    /// The groups: each with its colour, name, key and its open to-dos; a tap opens it; a new one at the end.
    @ViewBuilder private var groupsSection: some View {
        let list = store.issueList
        Section {
            if let list {
                ForEach(list.groups) { g in
                    NavigationLink { TodoGroupView(group: g) } label: {
                        HStack(spacing: 10) {
                            GroupDot(hex: g.color)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(g.name)
                                Text(store.multiplayer ? "\(g.key) · \(g.shared == true ? tr("shared") : tr("only you"))" : g.key)
                                    .font(.caption).foregroundStyle(.secondary)
                            }
                            Spacer()
                            Text(tr("{n} open", ["n": openCount(g, list)])).font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
                HStack {
                    Image(systemName: "plus").foregroundStyle(.secondary)
                    TextField(tr("New group"), text: $adding)
                        .submitLabel(.done)
                        .onSubmit { Task { await add() } }
                    if !adding.trimmingCharacters(in: .whitespaces).isEmpty {
                        Button(tr("Add")) { Task { await add() } }.buttonStyle(.borderless)
                    }
                }
            } else {
                SkeletonRows(count: 2)
            }
        } header: { Text(tr(T.groupsTitle)) } footer: {
            Text(store.multiplayer ? tr("The projects of the team (Bots' companies too). A shared group shows to everyone of this server.") : tr("Your projects (Bots' companies too)."))
        }
    }

    private func openCount(_ g: IssueGroup, _ list: IssueList) -> Int {
        list.issues.filter { $0.group == g.id && !IssueRules.closed($0) }.count
    }

    private func add() async {
        let name = adding.trimmingCharacters(in: .whitespaces)
        guard !name.isEmpty, let api = store.api else { return }
        do {
            let g = try await api.addIssueGroup(["name": name, "shared": store.multiplayer])
            adding = ""
            await store.loadIssues()
            openGroup = g
        } catch {
            self.error = error.localizedDescription
        }
    }

    /// Instant: the picker moves at once; a failed call moves it back and shows the error. The To-dos tab follows.
    private func save(_ key: String, _ value: String) async {
        guard let api = store.api, let before = personal else { return }
        if key == "todoStyle" { personal?.todoStyle = value }
        else if key == "agentTodos" { personal?.agentTodos = value }
        else { personal?.doneWindow = value }
        error = nil
        do {
            let p = try await api.setPersonal(key, value)
            personal = p
            store.personal = p
        } catch {
            personal = before
            self.error = error.localizedDescription
        }
    }
}

/// One group (the web's group row opened in place): its name, colour, who sees it and Remove. Removing keeps its
/// to-dos (without a group); the toast's Undo makes it again and puts them back.
struct TodoGroupView: View {
    @EnvironmentObject var store: Store
    @State var group: IssueGroup
    @State private var name = ""
    @State private var error: String?
    @State private var confirmRemove = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        Form {
            if let error { Section { Text(error).foregroundStyle(.red).font(.subheadline) } }
            Section {
                TextField(tr("Name"), text: $name)
                    .submitLabel(.done)
                    .onSubmit { Task { await rename() } }
                VStack(alignment: .leading, spacing: 8) {
                    Text(tr("Colour"))
                    HStack(spacing: 10) {
                        ForEach(TodoImportWords.colors, id: \.self) { c in
                            Button { Task { await save(["color": c]) } } label: {
                                ZStack {
                                    GroupDot(hex: c, size: 26)
                                    if group.color.lowercased() == c { Image(systemName: "checkmark").font(.caption.weight(.bold)).foregroundStyle(.white) }
                                }
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel(tr("Colour {c}", ["c": c]))
                            .accessibilityAddTraits(group.color.lowercased() == c ? .isSelected : [])
                        }
                    }
                }
                .padding(.vertical, 4)
                // Only on a shared server: a shared group shows to everyone of it.
                if store.multiplayer {
                    Toggle(tr("Shared with the team"), isOn: Binding(get: { group.shared == true }, set: { v in Task { await save(["shared": v]) } }))
                        .tint(Palette.live)
                }
            } header: { Text(group.key) }
            Section {
                Button(tr("Remove the group"), role: .destructive) { confirmRemove = true }
            } footer: { Text(tr("Its to-dos stay, without a group")) }
        }
        .navigationTitle(group.name)
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { name = group.name }
        .onDisappear { Task { await rename() } }
        .confirmationDialog(tr("Remove the group “{name}”?", ["name": group.name]), isPresented: $confirmRemove, titleVisibility: .visible) {
            Button(tr("Remove"), role: .destructive) { Task { await remove() } }
        } message: { Text(tr("Its to-dos stay, without a group")) }
    }

    private func rename() async {
        let n = name.trimmingCharacters(in: .whitespaces)
        guard !n.isEmpty, n != group.name else { return }
        await save(["name": n])
    }

    private func save(_ fields: [String: Any]) async {
        guard let api = store.api else { return }
        error = nil
        do {
            group = try await api.editIssueGroup(group.id, fields)
            name = group.name
            await store.loadIssues()
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func remove() async {
        guard let api = store.api else { return }
        let g = group
        let members = (store.issueList?.issues ?? []).filter { $0.group == g.id }.map(\.id)
        do {
            try await api.deleteIssueGroup(g.id)
            await store.loadIssues()
            dismiss()
            store.show(tr("Removed the group “{name}”", ["name": g.name]), undo: {
                Task {
                    guard let api = store.api else { return }
                    do {
                        let n = try await api.addIssueGroup(["name": g.name, "color": g.color, "shared": g.shared == true, "key": g.key])
                        for id in members { try await api.editIssue(id, ["group": n.id]) }
                    } catch {
                        store.notice = error.localizedDescription
                    }
                    await store.loadIssues()
                }
            }, reopen: nil)
        } catch {
            self.error = error.localizedDescription
        }
    }
}

// MARK: - Settings › To-dos › Import to-dos

struct TodoImportView: View {
    @EnvironmentObject var store: Store
    @State private var status: TodoImportStatus?
    @State private var error: String?

    var body: some View {
        Form {
            if let error { Section { Text(error).foregroundStyle(.red).font(.subheadline) } }
            Section {
                ForEach(TodoImportWords.sources, id: \.id) { s in
                    NavigationLink { TodoImportSourceView(source: s.id, label: s.label, reload: load) } label: {
                        Label {
                            Text(tr(s.label))
                            Text(status.map { TodoImportWords.stateLine($0.of(s.id), about: s.about) } ?? tr(s.about))
                        } icon: { TodoImportWords.icon(s.icon) }
                    }
                }
            } footer: {
                Text(tr("The open ones come over into shared groups. Run it again any time: it adds the new ones and closes what was closed there."))
            }
        }
        .navigationTitle(tr(SettingsTree.entry("todo-import").key))
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
    }

    private func load() async {
        // The demo has no server to ask: the rows show what each source needs.
        guard let api = store.api, store.pairing?.isDemo != true else { return }
        do { status = try await api.todoImportStatus(); error = nil } catch { self.error = error.localizedDescription }
    }
}

/// One source's page: what to pick (teams, repositories, a file), the run, and its last runs.
struct TodoImportSourceView: View {
    @EnvironmentObject var store: Store
    let source: String
    let label: String
    let reload: () async -> Void
    @State private var runs: [TodoImportRun] = []
    @State private var busy = false
    @State private var error: String?
    // Linear
    @State private var teams: LinearTeamList?
    @State private var needsKey = false
    @State private var key = ""
    // GitHub
    @State private var repos: GithubRepoList?
    @State private var filter = ""
    // Linear and GitHub: what is ticked.
    @State private var picked: Set<String> = []
    // CSV
    @State private var picking = false
    @State private var file: (name: String, text: String)?
    @State private var preview: TodoCsvPreview?

    var body: some View {
        Form {
            if let error { Section { Text(error).foregroundStyle(.red).font(.subheadline) } }
            switch source {
            case "linear": linear
            case "github": github
            default: csv
            }
            if !runs.isEmpty {
                Section {
                    ForEach(runs, id: \.at) { r in
                        VStack(alignment: .leading, spacing: 2) {
                            HStack {
                                Text(SecretWords.ago(r.at))
                                Spacer()
                                Text(TodoImportWords.runLine(r)).foregroundStyle(.secondary)
                            }
                            if let what = r.what, !what.isEmpty {
                                Text(what.joined(separator: ", ")).font(.caption).foregroundStyle(.secondary).lineLimit(2)
                            }
                        }
                    }
                } header: { Text(tr("Last runs")) }
            }
        }
        .navigationTitle(tr(label))
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
        .fileImporter(isPresented: $picking, allowedContentTypes: [.commaSeparatedText, .tabSeparatedText, .plainText], allowsMultipleSelection: false) { r in
            if case let .success(urls) = r, let url = urls.first { Task { await read(url) } }
        }
    }

    // MARK: Linear

    @ViewBuilder private var linear: some View {
        if needsKey {
            Section {
                SecureField("lin_api_…", text: $key) // i18n-ignore: the start of a Linear key
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .accessibilityLabel(tr("Linear API key"))
                Button(tr("Save key")) { Task { await saveKey() } }
                    .disabled(key.trimmingCharacters(in: .whitespaces).isEmpty || busy)
            } header: { Text(tr("Your Linear key")) } footer: {
                Text(tr("Make one in Linear under Settings › Account › Security & access › Personal API keys. It goes into your Keys as LINEAR_API_KEY."))
            }
        } else if let t = teams {
            if t.teams.isEmpty {
                Section { Text(tr("This Linear key sees no teams.")).foregroundStyle(.secondary) }
            } else {
                picks(title: tr("Teams"), items: t.teams.map(\.key)) { k in
                    HStack {
                        Text(t.teams.first { $0.key == k }?.name ?? k)
                        Text(k).font(.caption).foregroundStyle(.secondary)
                    }
                }
                Section {
                    runButton(busy ? tr("Importing from Linear…") : tr(picked.count == 1 ? "Import from {n} team" : "Import from {n} teams", ["n": picked.count])) { await runLinear() }
                } footer: {
                    if t.own == false { Text(tr("With this server's Linear key (it reads the whole workspace). Your own key goes into your Keys as LINEAR_API_KEY.")) }
                }
            }
        } else if error == nil {
            Section { Text(tr("Asking Linear for your teams…")).foregroundStyle(.secondary).shimmer() }
        }
    }

    // MARK: GitHub

    @ViewBuilder private var github: some View {
        if let r = repos {
            if r.repos.isEmpty {
                Section { Text(tr("Your GitHub login sees no repositories with issues.")).foregroundStyle(.secondary) }
            } else {
                picks(title: tr("Repositories"), items: r.repos.map(\.name)) { n in
                    HStack {
                        Text(n)
                        if r.repos.first(where: { $0.name == n })?.private == true { Text(tr("private")).font(.caption).foregroundStyle(.secondary) }
                    }
                }
                Section {
                    runButton(busy ? tr("Importing from GitHub…") : tr(picked.count == 1 ? "Import from {n} repository" : "Import from {n} repositories", ["n": picked.count])) { await runGithub() }
                } footer: { Text(tr("With your own GitHub login. Each repository becomes a group; pull requests stay out.")) }
            }
        } else if error == nil {
            Section { Text(tr("Asking GitHub for your repositories…")).foregroundStyle(.secondary).shimmer() }
        }
    }

    // MARK: CSV

    @ViewBuilder private var csv: some View {
        Section {
            Button { picking = true } label: {
                LabeledContent {
                    Text(file == nil ? tr("Choose a CSV file") : tr("Other file"))
                } label: {
                    Text(file?.name ?? tr("CSV file")).foregroundStyle(.primary)
                    if let p = preview {
                        Text(tr("{open} open of {rows} rows, into {groups}.", ["open": p.open, "rows": p.rows, "groups": p.groups.isEmpty ? "—" : p.groups.joined(separator: ", ")]))
                    } else if file != nil {
                        Text(tr("Reading the file…")).shimmer()
                    }
                }
            }
        } footer: {
            Text(tr("An export of Jira, Asana, Trello, ClickUp, Notion, Linear or any table with a title column. Taskdesk finds the columns itself and shows them first."))
        }
        if let p = preview {
            if p.columns["title"] != nil {
                Section {
                    ForEach(TodoImportWords.fields.filter { p.columns[$0.id] != nil }, id: \.id) { f in
                        LabeledContent(tr(f.name), value: p.columns[f.id] ?? "")
                    }
                } header: { Text(tr("Columns")) }
                if !p.sample.isEmpty {
                    Section {
                        ForEach(Array(p.sample.enumerated()), id: \.offset) { _, s in
                            HStack(alignment: .firstTextBaseline) {
                                if let k = s.key, !k.isEmpty { Text(k).font(.caption).foregroundStyle(.secondary) }
                                Text(s.text).lineLimit(2)
                                Spacer()
                                Text(IssueRules.name(s.status)).font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    } header: { Text(tr("First rows")) }
                }
                Section {
                    runButton(busy ? tr("Importing…") : tr(p.open == 1 ? "Import {n} to-do" : "Import {n} to-dos", ["n": p.open]), disabled: p.open == 0) { await runCsv() }
                }
            } else {
                Section { Text(tr("No title column found: the first row needs a header like Summary, Title, Name, Task name or Card name.")).foregroundStyle(.secondary) }
            }
        }
    }

    // MARK: Parts

    /// A list to tick (teams, repositories) with All / None in its head and a filter once it is long.
    @ViewBuilder private func picks<Row: View>(title: String, items: [String], @ViewBuilder row: @escaping (String) -> Row) -> some View {
        let shown = filter.isEmpty ? items : items.filter { $0.lowercased().contains(filter.lowercased()) }
        Section {
            if items.count > 8 {
                TextField(tr("Filter"), text: $filter)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
            }
            ForEach(shown, id: \.self) { id in
                Button {
                    if picked.contains(id) { picked.remove(id) } else { picked.insert(id) }
                } label: {
                    HStack {
                        Checkbox(on: picked.contains(id))
                        row(id).foregroundStyle(.primary)
                    }
                }
            }
        } header: {
            HStack {
                Text(title)
                Spacer()
                // One switch, as Mail's Select All / Deselect All: two plain words side by side read as one label.
                let all = shown.allSatisfy { picked.contains($0) }
                Button(all ? tr("Select none") : tr("Select all")) { if all { picked.subtract(shown) } else { picked.formUnion(shown) } }
                    .font(.caption.weight(.semibold)).buttonStyle(.borderless).textCase(nil)
            }
        }
    }

    private func runButton(_ title: String, disabled: Bool = false, _ action: @escaping () async -> Void) -> some View {
        Button { Task { await action() } } label: {
            HStack {
                Text(title)
                if busy { Spacer(); ShimmerMark() }
            }
        }
        .disabled(busy || disabled || (source != "csv" && picked.isEmpty))
    }

    // MARK: Calls

    private func load() async {
        guard let api = store.api else { return }
        error = nil
        runs = (try? await api.todoImportStatus())?.of(source)?.runs ?? []
        do {
            switch source {
            case "linear":
                needsKey = false
                let t = try await api.linearTeams()
                teams = t
                picked = Set(t.teams.map(\.key))
            case "github":
                repos = try await api.githubRepos()
            default: break
            }
        } catch APIError.http(_, let msg) where source == "linear" && msg.hasPrefix("No Linear key") {
            needsKey = true
        } catch {
            self.error = error.localizedDescription
        }
    }

    /// The key goes into the person's Keys as LINEAR_API_KEY (the same call as Settings › Passwords and keys › Keys).
    private func saveKey() async {
        let k = key.trimmingCharacters(in: .whitespaces)
        guard !k.isEmpty, let api = store.api else { return }
        busy = true
        defer { busy = false }
        do {
            _ = try await api.secretSet("LINEAR_API_KEY", k, title: "Linear API key") // i18n-ignore: the key's title in the vault
            key = ""
            await load()
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func runLinear() async {
        guard let api = store.api else { return }
        await run(from: "Linear") { try await api.importLinear(Array(picked)) } // i18n-ignore: a product name
    }

    private func runGithub() async {
        guard let api = store.api else { return }
        await run(from: "GitHub") { try await api.importGithub(Array(picked)) } // i18n-ignore: a product name
    }

    private func runCsv() async {
        guard let api = store.api, let f = file else { return }
        await run(from: f.name) { try await api.importCsv(f.text, name: f.name) }
        file = nil
        preview = nil
    }

    private func run(from: String, _ call: () async throws -> TodoImportResult) async {
        busy = true
        error = nil
        do {
            let r = try await call()
            busy = false
            store.show(TodoImportWords.text(from: from, r), undo: nil, reopen: nil)
            runs = (try? await store.api?.todoImportStatus())?.of(source)?.runs ?? runs
            await reload()
            await store.loadIssues()
        } catch {
            busy = false
            self.error = error.localizedDescription
        }
    }

    private func read(_ url: URL) async {
        guard let api = store.api else { return }
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        error = nil
        preview = nil
        do {
            let data = try Data(contentsOf: url)
            if data.count > 8 * 1024 * 1024 { error = tr("The file is larger than 8 MB."); return }
            let text = String(decoding: data, as: UTF8.self)
            file = (url.lastPathComponent, text)
            preview = try await api.previewCsv(text, name: url.lastPathComponent)
        } catch {
            file = nil
            self.error = error.localizedDescription
        }
    }
}
