import SwiftUI

/// Pure helpers and sheets for the Bots board (web/Bots.tsx, web/BotFolders.tsx, android BotBoard.kt):
/// filtering, folder tree edits (new, rename, delete, move), per-device empty folders and Bot order,
/// and quick face editing. Fixed Bots (Personal Assistant, Inbox manager) are never edited or moved.
enum BotBoard {
    static let sep = " / "

    static func canonicalPath(_ b: BotStats) -> String {
        let p = BotTree.project(b)
        let u = BotTree.units(b)
        if p.isEmpty {
            return u.isEmpty ? "" : BotTree.noProjectPath + sep + u.joined(separator: sep)
        }
        return ([p] + u).joined(separator: sep)
    }

    static func canonicalFolderPath(_ treePath: String, flat: Bool) -> String {
        if treePath == BotTree.noProjectPath || treePath.isEmpty { return "" }
        if flat && !treePath.hasPrefix(BotTree.noProjectPath) {
            return BotTree.noProjectPath + sep + treePath
        }
        return treePath
    }

    static func displayPath(_ canonical: String) -> String {
        if canonical.isEmpty || canonical == BotTree.noProjectPath { return tr("No project") }
        if canonical.hasPrefix(BotTree.noProjectPath + sep) {
            return String(canonical.dropFirst((BotTree.noProjectPath + sep).count))
        }
        if canonical == BotTree.personal { return tr("Personal") }
        return canonical
    }

    static func leafName(_ canonical: String) -> String {
        canonical.components(separatedBy: sep).last ?? canonical
    }

    static func fields(_ canonical: String) -> [String: Any] {
        let parsed = BotTree.splitPath(canonical)
        return ["company": parsed.project, "unit": parsed.units.joined(separator: sep)]
    }

    static func contains(_ parent: String, _ path: String) -> Bool {
        if parent.isEmpty { return false }
        return path.localizedCaseInsensitiveCompare(parent) == .orderedSame
            || path.lowercased().hasPrefix(parent.lowercased() + sep)
    }

    static func change(_ path: String, from: String, to: String?) -> String {
        guard contains(from, path) else { return path }
        if let to { return to + String(path.dropFirst(from.count)) }
        let parts = from.components(separatedBy: sep)
        guard parts.count > 1 else { return "" }
        let parent = parts.dropLast().joined(separator: sep)
        return parent == BotTree.noProjectPath ? "" : parent
    }

    static func renamedPath(_ from: String, toName name: String) -> String {
        let parts = from.components(separatedBy: sep)
        if parts.count <= 1 { return name }
        return (parts.dropLast() + [name]).joined(separator: sep)
    }

    static func canAddSubfolder(_ canonical: String) -> Bool {
        BotTree.splitPath(canonical).units.count < 3
    }

    static func matches(_ b: BotStats, text: String, state: String, group: String?) -> Bool {
        if let group {
            let p = BotTree.project(b)
            if group.isEmpty {
                if !p.isEmpty { return false }
            } else if p.localizedCaseInsensitiveCompare(group) != .orderedSame {
                return false
            }
        }
        if state == "working" && !b.working { return false }
        if state == "needs" && !b.needsYou && b.stuck == nil { return false }
        if b.isFixed && !state.isEmpty { return false }
        let q = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if q.isEmpty { return true }
        let hay = [
            b.bot.name, b.bot.job, b.bot.company, b.bot.unit, b.bot.metric?.text, b.channel,
            b.isAssistant ? "Personal Assistant WhatsApp" : nil,
            b.isInboxManager ? "Inbox manager" : nil,
        ].compactMap { $0 }.joined(separator: " ")
        return hay.localizedCaseInsensitiveContains(q)
    }

    static func allPaths(_ bots: [BotStats], empty: [String]) -> [String] {
        var seen: [String: String] = [:]
        for raw in empty + bots.map(canonicalPath) where !raw.isEmpty {
            let parts = raw.components(separatedBy: sep)
            for i in parts.indices {
                let p = parts.prefix(i + 1).joined(separator: sep)
                if p.isEmpty || p == BotTree.noProjectPath { continue }
                let k = p.lowercased()
                if seen[k] == nil { seen[k] = p }
            }
        }
        return seen.values.sorted { displayPath($0).localizedCaseInsensitiveCompare(displayPath($1)) == .orderedAscending }
    }

    static func groups(of bots: [BotStats]) -> [String] {
        var seen: [String: String] = [:]
        var hasOther = false
        for b in bots {
            let p = BotTree.project(b)
            if p.isEmpty { hasOther = true }
            else if seen[p.lowercased()] == nil { seen[p.lowercased()] = p }
        }
        let sorted = seen.values.sorted { a, b in
            if a == BotTree.personal { return b != BotTree.personal }
            if b == BotTree.personal { return false }
            return a.localizedCaseInsensitiveCompare(b) == .orderedAscending
        }
        return hasOther ? sorted + [""] : sorted
    }

    static func storageKey(pairing: Pairing?, person: String?) -> String {
        "\(pairing?.host ?? ""):\(pairing?.port ?? 0):\(person ?? "")"
    }

    static func loadFolders(key: String) -> [String] {
        UserDefaults.standard.stringArray(forKey: "botFolders:\(key)") ?? []
    }

    static func saveFolders(_ folders: [String], key: String) {
        UserDefaults.standard.set(folders, forKey: "botFolders:\(key)")
    }

    static func loadOrder(key: String) -> [String] {
        UserDefaults.standard.stringArray(forKey: "botOrder:\(key)") ?? []
    }

    static func saveOrder(_ order: [String], key: String) {
        UserDefaults.standard.set(order, forKey: "botOrder:\(key)")
    }

    static func ordered(_ bots: [BotStats], order: [String]) -> [BotStats] {
        guard !order.isEmpty else { return bots }
        let rank = Dictionary(uniqueKeysWithValues: order.enumerated().map { ($1, $0) })
        return bots.enumerated().sorted { a, b in
            let ra = rank[a.element.id] ?? Int.max
            let rb = rank[b.element.id] ?? Int.max
            return ra != rb ? ra < rb : a.offset < b.offset
        }.map(\.element)
    }
}

/// Quick face editor on the Bots board (web/BotFace.tsx `BotFaceEdit`).
struct BotFaceEdit: View {
    let bot: BotStats
    let onSave: (String) async -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var face: String
    @State private var saving = false

    init(bot: BotStats, onSave: @escaping (String) async -> Void) {
        self.bot = bot
        self.onSave = onSave
        _face = State(initialValue: bot.bot.face)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    HStack {
                        Spacer()
                        BotFaceView(face: face, size: 36)
                        Spacer()
                    }
                    .padding(.vertical, 6)
                    BotFacePicker(face: $face)
                        .padding(.vertical, 6)
                }
                Section(tr("Emoji")) {
                    TextField("🤖", text: Binding(
                        get: { BotGlyph.parse(face) == nil ? face : "" },
                        set: { v in
                            let t = v.trimmingCharacters(in: .whitespacesAndNewlines)
                            if !t.isEmpty { face = t }
                        }
                    ))
                }
            }
            .navigationTitle(tr("Change face"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(tr("Cancel")) { dismiss() }.disabled(saving) }
                ToolbarItem(placement: .confirmationAction) {
                    Button(tr("Save")) {
                        saving = true
                        Task {
                            await onSave(face.trimmingCharacters(in: .whitespacesAndNewlines))
                            saving = false
                            dismiss()
                        }
                    }.disabled(saving || face.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
        }
    }
}

/// Folder picker for moving a Bot on the Bots board.
struct BotMoveSheet: View {
    let bot: BotStats
    let paths: [String]
    let onMove: (String) async -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var target: String
    @State private var saving = false

    init(bot: BotStats, paths: [String], onMove: @escaping (String) async -> Void) {
        self.bot = bot
        self.paths = paths
        self.onMove = onMove
        _target = State(initialValue: BotBoard.canonicalPath(bot))
    }

    var body: some View {
        NavigationStack {
            List {
                ForEach([""] + paths, id: \.self) { path in
                    Button {
                        target = path
                    } label: {
                        HStack {
                            Text(BotBoard.displayPath(path)).foregroundStyle(Palette.ink)
                            Spacer()
                            if target.localizedCaseInsensitiveCompare(path) == .orderedSame {
                                Image(systemName: "checkmark").foregroundStyle(Palette.live)
                            }
                        }
                    }
                    .listRowBackground(Palette.surface)
                }
            }
            .listStyle(.insetGrouped)
            .scrollContentBackground(.hidden)
            .background(Palette.bg)
            .navigationTitle(tr("Move to folder"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(tr("Cancel")) { dismiss() }.disabled(saving) }
                ToolbarItem(placement: .confirmationAction) {
                    Button(tr("Save")) {
                        saving = true
                        Task {
                            await onMove(target)
                            saving = false
                            dismiss()
                        }
                    }.disabled(saving)
                }
            }
        }
    }
}

/// The Bots tab (docs/bots.md, web/Bots.tsx, android ui/BotsScreen.kt): filter bar, folder tree with folder actions,
/// quick face change, moving and reordering Bots, Inbox manager row, Hire a Bot, and Ended Bots.
struct BotsBoardView: View {
    let ended: [TaskItem]
    let openBot: (String) -> Void
    @EnvironmentObject var store: Store
    @AppStorage("botFoldedFolders") private var foldedBotFolders = ""

    @State private var query = ""
    @State private var stateFilter = ""
    @State private var groupFilter: String?
    @State private var emptyFolders: [String] = []
    @State private var botOrder: [String] = []

    @State private var showHire = false
    @State private var faceBot: BotStats?
    @State private var moveBot: BotStats?

    private enum FolderActionKind { case add, rename }
    private struct FolderEditState: Identifiable {
        let id = UUID()
        let kind: FolderActionKind
        let path: String
    }
    @State private var folderEdit: FolderEditState?
    @State private var folderName = ""
    @State private var deleteFolderPath: String?
    @State private var busy = false

    private var storageKey: String {
        BotBoard.storageKey(pairing: store.pairing, person: store.me?.person)
    }

    private var isFiltered: Bool {
        !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !stateFilter.isEmpty || groupFilter != nil
    }

    private var orderedBots: [BotStats] {
        BotBoard.ordered(store.bots, order: botOrder)
    }

    private var shownBots: [BotStats] {
        orderedBots.filter { BotBoard.matches($0, text: query, state: stateFilter, group: groupFilter) }
    }

    var body: some View {
        let folded = Set(foldedBotFolders.split(separator: "\n").map(String.init))
        let visibleEmpty = isFiltered ? [] : emptyFolders
        let tree = BotTree.rows(shownBots, folded: isFiltered ? [] : folded, empty: visibleEmpty)
        let flat = BotTree.isFlat(shownBots, empty: visibleEmpty)
        List {
            if store.offline {
                Section { OfflineNote() }.listRowBackground(Color.clear).listRowInsets(EdgeInsets())
            }
            if !stateFilter.isEmpty || groupFilter != nil {
                Section {
                    HStack {
                        Text(activeFilterText).font(.footnote).foregroundStyle(Palette.inkMuted)
                        Spacer()
                        Button(tr("Reset")) { resetFilters() }.font(.footnote.weight(.medium))
                    }
                    .listRowBackground(Palette.surface)
                }
            }
            if tree.isEmpty && !store.loaded {
                Section {
                    ForEach(0..<4, id: \.self) { i in
                        BotRowSkeleton(index: i)
                            .listRowBackground(Palette.surface)
                            .listRowInsets(EdgeInsets(top: 10, leading: 16, bottom: 10, trailing: 14))
                    }
                }
            }
            if tree.isEmpty && store.loaded {
                Text(isFiltered ? tr("No Bots match this filter.") : tr("No Bots yet."))
                    .font(.subheadline).foregroundStyle(Palette.inkFaint).frame(maxWidth: .infinity).padding(.vertical, 40)
                    .listRowBackground(Color.clear).listRowSeparator(.hidden)
            }
            if !tree.isEmpty {
                Section { ForEach(tree) { r in treeRow(r, flat: flat) } }
            }
            if !ended.isEmpty && !isFiltered {
                Section {
                    NavigationLink { endedPage } label: {
                        HStack(spacing: 8) {
                            Image(systemName: "archivebox").foregroundStyle(Palette.inkMuted)
                            Text(tr("Ended Bots")).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.ink)
                            Spacer(minLength: 4)
                            Text("\(ended.count)").font(.footnote.monospacedDigit()).foregroundStyle(Palette.inkFaint)
                        }
                    }
                    .listRowBackground(Palette.surface)
                }
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .background(Palette.bg)
        .environment(\.defaultMinListRowHeight, 48)
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: tr("Filter Bots"))
        .refreshable { await store.refresh() }
        .navigationTitle(tr("Bots"))
        .navigationBarTitleDisplayMode(.large)
        .toolbar {
            ToolbarItemGroup(placement: .topBarTrailing) {
                filterMenu
                Menu {
                    Button(tr("New folder"), systemImage: "folder.badge.plus") {
                        folderName = ""
                        folderEdit = FolderEditState(kind: .add, path: "")
                    }
                } label: {
                    Label(tr("More"), systemImage: "ellipsis.circle")
                }
                .disabled(store.offline || busy)
                Button { showHire = true } label: {
                    Label(tr("Hire a Bot"), systemImage: "plus")
                }
                .disabled(store.offline)
            }
        }
        .onAppear { loadDeviceState() }
        .onChange(of: storageKey) { _, _ in loadDeviceState() }
        .sheet(isPresented: $showHire) {
            HireBotSheet { id in openBot(id) }.environmentObject(store)
        }
        .sheet(item: $faceBot) { b in
            BotFaceEdit(bot: b) { newFace in
                _ = await store.run(b.id, "bot", body: ["face": newFace])
            }
        }
        .sheet(item: $moveBot) { b in
            BotMoveSheet(bot: b, paths: BotBoard.allPaths(store.bots, empty: emptyFolders)) { target in
                _ = await store.run(b.id, "bot", body: BotBoard.fields(target))
            }
        }
        .alert(folderAlertTitle, isPresented: Binding(get: { folderEdit != nil }, set: { if !$0 { folderEdit = nil } })) {
            TextField(tr("Name"), text: $folderName)
            Button(tr("Save")) {
                if let edit = folderEdit {
                    let clean = folderName.replacingOccurrences(of: "/", with: " ").trimmingCharacters(in: .whitespacesAndNewlines)
                    folderEdit = nil
                    if !clean.isEmpty { Task { await applyFolderEdit(edit, name: clean) } }
                }
            }
            Button(tr("Cancel"), role: .cancel) { folderEdit = nil }
        }
        .confirmationDialog(
            tr("Delete folder"),
            isPresented: Binding(get: { deleteFolderPath != nil }, set: { if !$0 { deleteFolderPath = nil } }),
            titleVisibility: .visible
        ) {
            Button(tr("Delete"), role: .destructive) {
                if let path = deleteFolderPath {
                    deleteFolderPath = nil
                    Task { await deleteFolder(path) }
                }
            }
        } message: {
            Text(tr("Bots will move to the parent folder."))
        }
    }

    private var folderAlertTitle: String {
        guard let edit = folderEdit else { return "" }
        switch edit.kind {
        case .rename: return tr("Rename folder")
        case .add: return edit.path.isEmpty ? tr("New folder") : tr("New subfolder")
        }
    }

    private var activeFilterText: String {
        var parts: [String] = []
        if stateFilter == "needs" { parts.append(tr("Needs you")) }
        else if stateFilter == "working" { parts.append(tr("Working")) }
        if let g = groupFilter {
            parts.append(g.isEmpty ? tr("Other") : (g == BotTree.personal ? tr("Personal") : g))
        }
        return parts.joined(separator: " · ")
    }

    private var filterMenu: some View {
        let active = !stateFilter.isEmpty || groupFilter != nil
        let groups = BotBoard.groups(of: store.bots)
        return Menu {
            Section {
                filterButton(tr("All"), selected: stateFilter.isEmpty) { stateFilter = "" }
                filterButton(tr("Needs you"), selected: stateFilter == "needs") { stateFilter = "needs" }
                filterButton(tr("Working"), selected: stateFilter == "working") { stateFilter = "working" }
            }
            Section {
                filterButton(tr("All groups"), selected: groupFilter == nil) { groupFilter = nil }
                ForEach(groups, id: \.self) { g in
                    let label = g.isEmpty ? tr("Other") : (g == BotTree.personal ? tr("Personal") : g)
                    filterButton(label, selected: groupFilter == g) { groupFilter = g }
                }
            }
            if isFiltered {
                Section {
                    Button(tr("Reset")) { resetFilters() }
                }
            }
        } label: {
            Label(tr("Filter Bots"), systemImage: active ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease.circle")
        }
    }

    private func filterButton(_ title: String, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            if selected { Label(title, systemImage: "checkmark") } else { Text(title) }
        }
    }

    @ViewBuilder private func treeRow(_ r: BotTree.Row, flat: Bool) -> some View {
        let indent = CGFloat(r.depth) * 18
        switch r.kind {
        case let .folder(name, path, count, isFolded):
            let shown = name.isEmpty ? tr("No project") : (r.depth == 0 && name == BotTree.personal ? tr("Personal") : name)
            let canonical = BotBoard.canonicalFolderPath(path, flat: flat)
            HStack(spacing: 8) {
                Button {
                    Haptics.selection()
                    withAnimation(.snappy) {
                        var set = Set(foldedBotFolders.split(separator: "\n").map(String.init))
                        if isFolded { set.remove(path) } else { set.insert(path) }
                        foldedBotFolders = set.sorted().joined(separator: "\n")
                    }
                } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "chevron.right").font(.caption2.weight(.semibold)).foregroundStyle(Palette.inkFaint)
                            .rotationEffect(.degrees(isFolded ? 0 : 90))
                        Image(systemName: "folder").font(.subheadline).foregroundStyle(Palette.inkMuted)
                        Text(shown).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.ink).lineLimit(1)
                        Spacer(minLength: 4)
                        Text("\(count)").font(.footnote.monospacedDigit()).foregroundStyle(Palette.inkFaint)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(isFolded ? tr("{name}, {n}, folded", ["name": shown, "n": count]) : tr("{name}, {n}", ["name": shown, "n": count]))
                .accessibilityHint(isFolded ? tr("Shows the group") : tr("Folds the group"))
                if !store.offline && !busy && !canonical.isEmpty {
                    Menu {
                        folderMenuItems(canonical: canonical)
                    } label: {
                        Image(systemName: "ellipsis").font(.subheadline).foregroundStyle(Palette.inkMuted)
                            .frame(width: 28, height: 28)
                    }
                    .buttonStyle(.borderless)
                    .accessibilityLabel(tr("More"))
                }
            }
            .padding(.leading, indent)
            .listRowBackground(Palette.surface)
            .contextMenu {
                if !store.offline && !busy && !canonical.isEmpty { folderMenuItems(canonical: canonical) }
            }
        case let .bot(b):
            botRowContent(b)
                .padding(.leading, indent)
                .listRowBackground(Palette.surface)
                .listRowInsets(EdgeInsets(top: 10, leading: 16, bottom: 10, trailing: 14))
                .contextMenu {
                    if !b.isFixed && !store.offline && !busy { botMenuItems(b) }
                }
        }
    }

    @ViewBuilder private func folderMenuItems(canonical: String) -> some View {
        if BotBoard.canAddSubfolder(canonical) {
            Button(tr("New subfolder"), systemImage: "folder.badge.plus") {
                folderName = ""
                folderEdit = FolderEditState(kind: .add, path: canonical)
            }
        }
        Button(tr("Rename folder"), systemImage: "pencil") {
            folderName = BotBoard.leafName(canonical)
            folderEdit = FolderEditState(kind: .rename, path: canonical)
        }
        Button(tr("Delete folder"), systemImage: "trash", role: .destructive) {
            deleteFolderPath = canonical
        }
    }

    @ViewBuilder private func botRowContent(_ b: BotStats) -> some View {
        if b.isAssistant {
            // The Personal Assistant lives in WhatsApp: its row only shows how it is doing.
            BotRow(b: b)
        } else {
            HStack(spacing: 8) {
                Button { Haptics.selection(); openBot(b.id) } label: {
                    HStack(spacing: 8) {
                        BotRow(b: b)
                        Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(Palette.inkFaint)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                if !b.isFixed && !store.offline && !busy {
                    Menu {
                        botMenuItems(b)
                    } label: {
                        Image(systemName: "ellipsis").font(.subheadline).foregroundStyle(Palette.inkMuted)
                            .frame(width: 28, height: 28)
                    }
                    .buttonStyle(.borderless)
                    .accessibilityLabel(tr("More"))
                }
            }
        }
    }

    @ViewBuilder private func botMenuItems(_ b: BotStats) -> some View {
        let peers = orderedBots.filter { !$0.isFixed && BotBoard.canonicalPath($0).localizedCaseInsensitiveCompare(BotBoard.canonicalPath(b)) == .orderedSame }
        let idx = peers.firstIndex(where: { $0.id == b.id })
        Button(tr("Change face"), systemImage: "face.smiling") { faceBot = b }
        Button(tr("Move to folder"), systemImage: "folder") { moveBot = b }
        if let idx, idx > 0 {
            Button(tr("Move up"), systemImage: "arrow.up") { reorderBot(b.id, with: peers[idx - 1].id) }
        }
        if let idx, idx + 1 < peers.count {
            Button(tr("Move down"), systemImage: "arrow.down") { reorderBot(b.id, with: peers[idx + 1].id) }
        }
    }

    private var endedPage: some View {
        List {
            ForEach(ended) { t in
                Button { Haptics.selection(); openBot(t.id) } label: {
                    HStack(spacing: 8) {
                        TaskRow(task: t, owner: store.rowOwner(t), unread: store.isUnread(t))
                        Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(Palette.inkFaint)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .listRowBackground(Palette.surface)
                .listRowInsets(EdgeInsets(top: 12, leading: 16, bottom: 12, trailing: 14))
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .background(Palette.bg)
        .navigationTitle(tr("Ended Bots"))
        .navigationBarTitleDisplayMode(.inline)
    }

    private func resetFilters() {
        query = ""
        stateFilter = ""
        groupFilter = nil
    }

    private func loadDeviceState() {
        emptyFolders = BotBoard.loadFolders(key: storageKey)
        botOrder = BotBoard.loadOrder(key: storageKey)
    }

    private func saveEmptyFolders(_ next: [String]) {
        var seen: Set<String> = []
        let deduped = next.filter { !$0.isEmpty && seen.insert($0.lowercased()).inserted }
        emptyFolders = deduped
        BotBoard.saveFolders(deduped, key: storageKey)
    }

    private func reorderBot(_ id: String, with target: String) {
        var ids = orderedBots.map(\.id)
        guard let a = ids.firstIndex(of: id), let b = ids.firstIndex(of: target) else { return }
        ids.swapAt(a, b)
        botOrder = ids
        BotBoard.saveOrder(ids, key: storageKey)
    }

    private func applyFolderEdit(_ edit: FolderEditState, name: String) async {
        busy = true
        defer { busy = false }
        switch edit.kind {
        case .add:
            let nextPath = edit.path.isEmpty ? name : edit.path + BotBoard.sep + name
            saveEmptyFolders(emptyFolders + [nextPath])
        case .rename:
            let from = edit.path
            let to = BotBoard.renamedPath(from, toName: name)
            for b in store.bots where !b.isFixed && BotBoard.contains(from, BotBoard.canonicalPath(b)) {
                let next = BotBoard.change(BotBoard.canonicalPath(b), from: from, to: to)
                _ = await store.run(b.id, "bot", body: BotBoard.fields(next))
            }
            saveEmptyFolders(emptyFolders.map { BotBoard.change($0, from: from, to: to) })
        }
    }

    private func deleteFolder(_ path: String) async {
        busy = true
        defer { busy = false }
        for b in store.bots where !b.isFixed && BotBoard.contains(path, BotBoard.canonicalPath(b)) {
            let next = BotBoard.change(BotBoard.canonicalPath(b), from: path, to: nil)
            _ = await store.run(b.id, "bot", body: BotBoard.fields(next))
        }
        let nextEmpty = emptyFolders
            .filter { !BotBoard.contains(path, $0) }
            .map { BotBoard.change($0, from: path, to: nil) }
        saveEmptyFolders(nextEmpty)
    }
}
