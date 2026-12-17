import SwiftUI

/// "Share to…": what another app shared (TaskdeskShare, ShareInbox.swift) goes into a new task or into any session I may
/// write into, like WhatsApp's chat picker. Picking a session opens its chat with the files attached and the text in
/// the reply box, so I write my message and send it there; a message into an archived or reminded task brings it back
/// (the server's reply route), as when I write into it in the app.
/// This is its search, web/sharetargets.ts written again: every word of the query in the title or the folder, any case,
/// in the list's own order. Every case of web/sharetargets.cases.json runs in ShareTargetsTests (and on the web and
/// Android): change them together.
enum ShareTargets {
    struct Item: Equatable {
        var id: String
        var title: String
        var cwd: String?
    }

    static func ids(_ tasks: [Item], query: String = "") -> [String] {
        SearchMatch.filter(tasks, query) { [$0.title, folder($0.cwd)] }.map(\.id)
    }

    static func folder(_ cwd: String?) -> String {
        cwd?.split(separator: "/").last.map(String.init) ?? ""
    }
}

/// The sheet that opens when something was shared: the task list's own views, New task right on top. The same chips
/// as the list (ViewChips: Active, Later, Archive, Flows), the Bots under Active, Mine or Everyone on a shared server
/// (WhoFilter), the same rows (TaskRow, BotRow); a search filters them (ShareTargets).
struct SharePicker: View {
    @EnvironmentObject var store: Store
    let share: Store.SharedDraft
    /// New task with the share (NewTaskView takes it).
    let newTask: () -> Void
    /// Into this session: its chat opens with the share in the reply box.
    let into: (String) -> Void
    let cancel: () -> Void
    @State private var query = ""
    @State private var section: Section4 = .input

    private var searching: Bool { !SearchMatch.terms(query).isEmpty }
    private var rows: [TaskItem] {
        SearchMatch.filter(store.listed(section), query) { [$0.rowTitle, ShareTargets.folder($0.cwd)] }
    }
    /// The Bots, under Active as in the list. The Personal Assistant lives in WhatsApp: no chat to share into.
    private var bots: [BotStats] {
        guard section == .input, store.me?.caps?.bots == true else { return [] }
        return SearchMatch.filter(store.bots.filter { !$0.isAssistant }, query) { [$0.bot.name] }
    }

    var body: some View {
        NavigationStack {
            List {
                Section { SharePreview(share: share) }
                if !searching {
                    Section {
                        Button(action: newTask) {
                            Label(tr("New chat"), systemImage: "square.and.pencil").font(.body.weight(.semibold))
                        }
                        .accessibilityHint(tr("Starts a new chat with what you shared"))
                    }
                }
                ViewChips(section: $section)
                if store.showsWho { WhoFilter() }
                if !rows.isEmpty {
                    Section {
                        ForEach(rows) { t in
                            Button { into(t.id) } label: {
                                TaskRow(task: t, owner: store.rowOwner(t), unread: store.isUnread(t), searchQuery: query).contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                        }
                        ArchiveMore(section: section)
                    }
                }
                if section == .archived {
                    // The archive comes in pages (Store.loadArchive): the first when it opens, the next at its end.
                    Color.clear.frame(height: 0).listRowBackground(Color.clear).listRowSeparator(.hidden)
                        .task { await store.loadArchive(first: true) }
                }
                ForEach(TaskListView.botGroups(bots), id: \.name) { g in
                    Section {
                        ForEach(g.bots) { b in
                            Button { into(b.id) } label: { BotRow(b: b, searchQuery: query).contentShape(Rectangle()) }
                                .buttonStyle(.plain)
                        }
                    } header: {
                        Text(g.name.isEmpty ? "Bots" : tr("Bots: {name}", ["name": TaskListView.groupName(g.name)]))
                    }
                }
                if rows.isEmpty && bots.isEmpty && store.loaded {
                    if searching {
                        SearchEmptyView(query: query, things: tr("chats")) { query = "" }
                    } else {
                        Text(TaskListView.emptyNote(section, store))
                            .foregroundStyle(.secondary).frame(maxWidth: .infinity).padding(.vertical, 24)
                            .listRowBackground(Color.clear).listRowSeparator(.hidden)
                    }
                }
            }
            .listStyle(.insetGrouped)
            .scrollContentBackground(.hidden)
            .background(Palette.bg)
            .pinnedSearch($query, prompt: tr("Search chats"))
            .navigationTitle(tr("Share to…"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(tr("Cancel"), action: cancel) } }
            .task { if store.tasks.isEmpty { await store.refresh() } }
        }
    }
}

/// What was shared, in one row: the files' names (an image's thumbnail) and the start of the text.
private struct SharePreview: View {
    let share: Store.SharedDraft

    var body: some View {
        HStack(spacing: 12) {
            if let img = share.files.lazy.compactMap({ UIImage(contentsOfFile: $0.path)?.preparingThumbnail(of: CGSize(width: 88, height: 88)) }).first {
                Image(uiImage: img).resizable().scaledToFill().frame(width: 44, height: 44).clipShape(RoundedRectangle(cornerRadius: 8))
            } else {
                Image(systemName: share.files.isEmpty ? "text.alignleft" : "doc").font(.title3).foregroundStyle(Palette.inkMuted)
                    .frame(width: 44, height: 44).background(Palette.inkMuted.opacity(0.12), in: RoundedRectangle(cornerRadius: 8))
            }
            VStack(alignment: .leading, spacing: 2) {
                if !share.files.isEmpty {
                    Text(share.files.count == 1 ? share.files[0].lastPathComponent : tr("{count} files", ["count": "\(share.files.count)"]))
                        .font(.subheadline.weight(.semibold)).lineLimit(1)
                }
                if !share.text.isEmpty { Text(share.text).font(.footnote).foregroundStyle(.secondary).lineLimit(2) }
            }
        }
        .accessibilityElement(children: .combine)
    }
}
