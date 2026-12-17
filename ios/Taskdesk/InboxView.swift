import SwiftUI

private let inboxOutboxPath = "/api/inbox/outbox"

private func inboxStamp(_ ms: Double) -> String {
    let f = DateFormatter()
    f.locale = L10n.shared.locale
    f.dateStyle = .short
    f.timeStyle = .short
    return f.string(from: Date(timeIntervalSince1970: ms / 1000))
}

private func inboxDayString(_ date: Date) -> String {
    let f = DateFormatter()
    f.calendar = Calendar(identifier: .gregorian)
    f.locale = Locale(identifier: "en_US_POSIX")
    f.timeZone = .current
    f.dateFormat = "yyyy-MM-dd"
    return f.string(from: date)
}

private func inboxQueryPath(_ base: String, items: [URLQueryItem]) -> String {
    var c = URLComponents()
    c.path = base
    c.queryItems = items
    return c.string ?? base
}

private func safeWebURL(_ link: String?) -> URL? {
    guard let link, let url = URL(string: link), let scheme = url.scheme?.lowercased(),
          scheme == "https" || scheme == "http" else { return nil }
    return url
}

/// Settings › App › Advanced › Undo send (0, 5, 10, 20 s), persisted via POST /api/inbox/outbox/settings.
struct UndoSendPicker: View {
    let api: API
    @State private var seconds: Int?
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if let seconds {
                Picker(tr(SettingsTree.App.undoSend), selection: Binding(
                    get: { seconds },
                    set: { value in Task { await save(value) } }
                )) {
                    ForEach([0, 5, 10, 20], id: \.self) { v in
                        Text(v == 0 ? tr("Off") : "\(v) s").tag(v)
                    }
                }
            } else {
                HStack {
                    Text(tr(SettingsTree.App.undoSend))
                    Spacer()
                    if error == nil { Skeleton(width: 64, height: 18) }
                }
            }
            if let error {
                Text(error).font(.caption).foregroundStyle(.red)
            }
        }
        .task { await load() }
    }

    private func load() async {
        do {
            let out = try JSONDecoder().decode(Mailbox.Outbox.self, from: await api.send(inboxOutboxPath))
            seconds = out.undoSeconds
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func save(_ value: Int) async {
        let prev = seconds
        seconds = value
        error = nil
        do {
            _ = try await api.send("\(inboxOutboxPath)/settings", method: "POST", body: ["undoSeconds": value])
        } catch {
            seconds = prev
            self.error = error.localizedDescription
        }
    }
}

private struct EditMail: Identifiable, Equatable {
    let id = UUID()
    var source: String
    var thread: String?
    var body: Mailbox.MailBody = Mailbox.MailBody()
}

@MainActor
private final class InboxModel: ObservableObject {
    let api: API
    @Published var view = "Inbox"
    @Published var channel = ""
    @Published var query = ""
    @Published var data: Mailbox.InboxData?
    @Published var searchResult: Mailbox.Search?
    @Published var searching = false
    @Published var out: [Mailbox.OutItem] = []
    @Published var busy = false
    @Published var error: String?
    @Published var openThread: Mailbox.Thread?
    @Published var draft: EditMail?

    init(api: API) {
        self.api = api
    }

    func read<T: Decodable>(_ path: String, _ type: T.Type, timeout: TimeInterval? = nil) async throws -> T {
        try JSONDecoder().decode(T.self, from: await api.send(path, timeout: timeout))
    }

    func load() async {
        do {
            let d = try await read("/api/inbox", Mailbox.InboxData.self)
            data = d
            if !channel.isEmpty && !d.sources.contains(where: { $0.id == channel }) {
                channel = ""
            }
            error = nil
            await refreshOut()
        } catch is CancellationError {
        } catch {
            self.error = error.localizedDescription
        }
    }

    func refreshOut() async {
        do {
            let box = try await read(inboxOutboxPath, Mailbox.Outbox.self)
            out = box.items.filter { ["waiting", "failed", "sending"].contains($0.state) }
        } catch is CancellationError {
        } catch {
            self.error = error.localizedDescription
        }
    }

    func run(_ work: @escaping () async throws -> Void) {
        guard !busy else { return }
        busy = true
        error = nil
        Task {
            defer { busy = false }
            do {
                try await work()
            } catch is CancellationError {
            } catch {
                self.error = error.localizedDescription
            }
        }
    }

    func readThread(_ id: String) async throws {
        var t = try await read("/api/inbox/threads/\(id)", Mailbox.Thread.self)
        openThread = t
        if t.unread == true {
            _ = try await api.send("/api/inbox/threads/\(id)", method: "POST", body: ["unread": false])
            t.unread = false
            openThread = t
            await load()
        }
    }

    func open(_ id: String) {
        run { try await self.readThread(id) }
    }
}

struct InboxView: View {
    let api: API
    @Binding var showChannels: Bool
    let openTask: (String) -> Void
    @StateObject private var box: InboxModel
    @State private var showCalendar = false

    init(api: API, showChannels: Binding<Bool>, openTask: @escaping (String) -> Void) {
        self.api = api
        self._showChannels = showChannels
        self.openTask = openTask
        self._box = StateObject(wrappedValue: InboxModel(api: api))
    }

    var body: some View {
        NavigationStack {
            InboxListView(box: box, showChannels: $showChannels, showCalendar: $showCalendar)
                .navigationDestination(isPresented: Binding(
                    get: { box.openThread != nil },
                    set: { if !$0 { box.openThread = nil } }
                )) {
                    if let thread = box.openThread {
                        InboxThreadView(box: box, thread: thread, openTask: openTask)
                    }
                }
        }
        .sheet(isPresented: $showChannels) {
            NavigationStack { InboxChannelsView(box: box) }
        }
        .sheet(isPresented: $showCalendar) {
            NavigationStack { InboxCalendarView(box: box) }
        }
        .sheet(item: $box.draft) { edit in
            NavigationStack { InboxComposerView(box: box, edit: edit) }
        }
    }
}

private struct InboxListView: View {
    @ObservedObject var box: InboxModel
    @Binding var showChannels: Bool
    @Binding var showCalendar: Bool

    private let viewTabs = ["Inbox", "Later", "Archived", "Scheduled"] // i18n-ignore: tr() where shown

    var body: some View {
        Group {
            if let data = box.data {
                listBody(data)
            } else if let err = box.error {
                VStack(spacing: 12) {
                    Text(err).foregroundStyle(.red).multilineTextAlignment(.center)
                    Button(tr("Retry")) { Task { await box.load() } }
                }
                .padding()
            } else {
                List { SkeletonRows(count: 5) }
            }
        }
        .navigationTitle(tr("Inbox"))
        .searchable(text: $box.query, prompt: tr("Search"))
        .toolbar {
            ToolbarItemGroup(placement: .topBarTrailing) {
                if let first = box.data?.sources.first(where: { $0.channel == "email" && $0.connector != nil }) {
                    Button {
                        box.draft = EditMail(source: first.id)
                    } label: {
                        Image(systemName: "square.and.pencil")
                    }
                    .accessibilityLabel(tr("New mail"))
                }
                Button { showCalendar = true } label: { Image(systemName: "calendar") }
                    .accessibilityLabel(tr("Calendar"))
                Button { Task { await box.load() } } label: { Image(systemName: "arrow.clockwise") }
                    .accessibilityLabel(tr("Refresh"))
                Button { showChannels = true } label: { Image(systemName: "gearshape") }
                    .accessibilityLabel(tr("Channels and style"))
            }
        }
        .task {
            while !Task.isCancelled {
                if !box.busy { await box.load() }
                try? await Task.sleep(nanoseconds: 30_000_000_000)
            }
        }
        .task(id: box.out.map(\.id).joined(separator: ",") + "|" + box.out.map(\.state).joined(separator: ",")) {
            while !Task.isCancelled && box.out.contains(where: { $0.state != "failed" }) {
                try? await Task.sleep(nanoseconds: 2_000_000_000)
                if !box.busy { await box.refreshOut() }
            }
        }
        .task(id: box.query) {
            box.searchResult = nil
            let q = box.query.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !q.isEmpty else { box.searching = false; return }
            box.searching = true
            try? await Task.sleep(nanoseconds: 400_000_000)
            guard !Task.isCancelled else { return }
            do {
                let path = inboxQueryPath("/api/inbox/search", items: [URLQueryItem(name: "q", value: q)])
                box.searchResult = try await box.read(path, Mailbox.Search.self)
                box.error = nil
            } catch is CancellationError {
            } catch {
                box.error = error.localizedDescription
            }
            box.searching = false
        }
    }

    @ViewBuilder
    private func listBody(_ data: Mailbox.InboxData) -> some View {
        let now = Date().timeIntervalSince1970 * 1000
        let trimmed = box.query.trimmingCharacters(in: .whitespacesAndNewlines)
        let groups: [(id: String, label: String)] = {
            if !trimmed.isEmpty { return [("matches", "Search")] } // i18n-ignore: tr() where shown
            switch box.view {
            case "Later": return [("later", "Later")] // i18n-ignore: tr() where shown
            case "Archived": return [("done", "Archived")] // i18n-ignore: tr() where shown
            case "Scheduled": return []
            default: return Mailbox.groups
            }
        }()
        let groupIds = Set(groups.map(\.id))
        let localHits = Set(box.searchResult?.local ?? [])
        let visible = data.threads.filter { t in
            (box.channel.isEmpty || t.source == box.channel) &&
            (trimmed.isEmpty ? groupIds.contains(t.group(now: now)) : localHits.contains(t.id))
        }.sorted { $0.last > $1.last }
        let outItems = box.out.filter { box.view == "Scheduled" || ($0.sendAt < now + 21_000 && $0.state != "failed") }

        List {
            if let err = box.error {
                Section {
                    Text(err).font(.footnote).foregroundStyle(.red)
                }
            }

            if trimmed.isEmpty {
                Section {
                    Picker(tr("Inbox"), selection: $box.view) {
                        ForEach(viewTabs, id: \.self) { tab in
                            Text(tr(tab)).tag(tab)
                        }
                    }
                    .pickerStyle(.segmented)
                    .listRowInsets(EdgeInsets(top: 6, leading: 12, bottom: 6, trailing: 12))
                    .listRowBackground(Color.clear)

                    if data.sources.count > 1 {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 8) {
                                channelChip(id: "", label: tr("All"))
                                ForEach(data.sources) { s in
                                    channelChip(id: s.id, label: s.title)
                                }
                            }
                            .padding(.vertical, 2)
                        }
                        .listRowInsets(EdgeInsets(top: 0, leading: 12, bottom: 6, trailing: 12))
                        .listRowBackground(Color.clear)
                    }
                }
            }

            if !outItems.isEmpty {
                Section(tr("Scheduled")) {
                    ForEach(outItems) { item in
                        HStack(alignment: .center, spacing: 8) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(item.error ?? inboxStamp(item.sendAt))
                                    .font(.caption)
                                    .foregroundStyle(item.error != nil ? .red : .secondary)
                                Text(item.body.text ?? "")
                                    .lineLimit(1)
                                    .font(.subheadline)
                            }
                            Spacer()
                            if item.state == "waiting" {
                                Button(tr("Undo send")) {
                                    box.run {
                                        _ = try await box.api.send("\(inboxOutboxPath)/\(item.id)/cancel", method: "POST")
                                        box.out.removeAll { $0.id == item.id }
                                        await box.load()
                                        box.draft = EditMail(source: item.source, thread: item.thread, body: item.body)
                                    }
                                }
                                .buttonStyle(.bordered)
                                .controlSize(.small)
                            }
                        }
                    }
                }
            }

            if !trimmed.isEmpty && box.searching && box.searchResult == nil {
                Section { SkeletonRows(count: 3) }
            }

            if visible.isEmpty && trimmed.isEmpty && (box.view != "Scheduled" || outItems.isEmpty) {
                Section {
                    VStack(alignment: .leading, spacing: 10) {
                        Text(tr("Nothing here yet")).foregroundStyle(.secondary)
                        if data.sources.isEmpty {
                            Button(tr("Channels and style")) { showChannels = true }
                                .buttonStyle(InkButtonStyle(small: true))
                        }
                    }
                    .padding(.vertical, 8)
                }
            }

            ForEach(groups, id: \.id) { g in
                let rows = visible.filter { !trimmed.isEmpty || $0.group(now: now) == g.id }
                if !rows.isEmpty {
                    Section(tr(g.label)) {
                        ForEach(rows) { t in
                            Button { box.open(t.id) } label: {
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(t.title)
                                        .font(.subheadline)
                                        .fontWeight(t.unread == true ? .bold : .medium)
                                        .foregroundStyle(.primary)
                                        .lineLimit(2)
                                    let preview = t.summary ?? t.messages.last?.text ?? ""
                                    if !preview.isEmpty {
                                        Text(preview)
                                            .font(.subheadline)
                                            .foregroundStyle(.secondary)
                                            .lineLimit(2)
                                    }
                                    let meta = [data.sources.first(where: { $0.id == t.source })?.title, inboxStamp(t.last)]
                                        .compactMap { $0 }.joined(separator: " · ")
                                    Text(meta)
                                        .font(.caption)
                                        .foregroundStyle(.tertiary)
                                }
                                .padding(.vertical, 2)
                            }
                        }
                    }
                }
            }

            if let res = box.searchResult {
                if !res.errors.isEmpty {
                    Section {
                        ForEach(Array(res.errors.enumerated()), id: \.offset) { _, p in
                            Text(p.error).font(.caption).foregroundStyle(.red)
                        }
                    }
                }
                let remote = res.remote.filter { hit in
                    (hit.known == nil || !localHits.contains(hit.known!)) &&
                    (box.channel.isEmpty || hit.source == box.channel)
                }
                if !remote.isEmpty {
                    Section(tr("Search")) {
                        ForEach(Array(remote.enumerated()), id: \.offset) { _, hit in
                            VStack(alignment: .leading, spacing: 4) {
                                let label = hit.subject.isEmpty ? hit.from : hit.subject
                                if let known = hit.known {
                                    Button(label) { box.open(known) }
                                } else if data.sources.contains(where: { $0.id == hit.source && $0.connector != nil && ($0.channel == "slack" || $0.channel == "email") }) {
                                    Button(label) {
                                        box.run {
                                            let raw = try await box.api.send("/api/inbox/open", method: "POST", body: ["source": hit.source, "ext": hit.ext])
                                            let brief = try JSONDecoder().decode(Mailbox.Thread.self, from: raw)
                                            try await box.readThread(brief.id)
                                        }
                                    }
                                } else if let url = safeWebURL(hit.url) {
                                    Link(label, destination: url)
                                } else {
                                    Text(label).fontWeight(.medium)
                                }
                                if !hit.snippet.isEmpty {
                                    Text(hit.snippet).font(.caption).foregroundStyle(.secondary).lineLimit(2)
                                }
                            }
                            .padding(.vertical, 2)
                        }
                    }
                }
            }
        }
        .refreshable { await box.load() }
    }

    private func channelChip(id: String, label: String) -> some View {
        let selected = box.channel == id
        return Button(label) { box.channel = id }
            .font(.caption)
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .background(selected ? Color.accentColor.opacity(0.18) : Color.secondary.opacity(0.12))
            .foregroundStyle(selected ? Color.accentColor : Color.primary)
            .clipShape(Capsule())
    }
}

private struct InboxThreadView: View {
    @ObservedObject var box: InboxModel
    let thread: Mailbox.Thread
    let openTask: (String) -> Void

    @State private var question = ""
    @State private var slackMessages: [Mailbox.SlackMessage] = []
    @State private var slackRefresh = 0
    @State private var showSnooze = false
    @State private var snoozeDate = Date().addingTimeInterval(3600)

    private var source: Mailbox.Source? { box.data?.sources.first { $0.id == thread.source } }
    private var path: String { "/api/inbox/threads/\(thread.id)" }
    private var isGmail: Bool { source?.channel == "email" && source?.connector != nil }
    private var isSlack: Bool { source?.channel == "slack" && source?.connector != nil }

    private let quickEmoji: [(key: String, glyph: String)] = [
        ("white_check_mark", "✅"), ("eyes", "👀"), ("raised_hands", "🙌"),
        ("+1", "👍"), ("heart", "❤️"), ("joy", "😂"), ("tada", "🎉"), ("pray", "🙏"),
    ]

    var body: some View {
        List {
            if let err = box.error {
                Section { Text(err).font(.footnote).foregroundStyle(.red) }
            }

            Section {
                if let source {
                    Text(source.title).font(.caption).foregroundStyle(.secondary)
                }
                if let summary = thread.summary, !summary.isEmpty {
                    Text(summary).font(.subheadline)
                }
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        if thread.state != "done" {
                            Button(tr("Done")) {
                                change(["state": "done", "snoozeUntil": NSNull()])
                            }.buttonStyle(.bordered)
                        }
                        if thread.state == "done" || thread.snoozeUntil != nil {
                            Button(tr("Move to Inbox")) {
                                change(["state": thread.draft == nil ? "needs" : "draft", "snoozeUntil": NSNull()])
                            }.buttonStyle(.bordered)
                        }
                        Button(tr("Mark unread")) {
                            change(["unread": true])
                        }.buttonStyle(.bordered)
                        Button(tr("Later")) {
                            snoozeDate = Date().addingTimeInterval(3600)
                            showSnooze = true
                        }.buttonStyle(.bordered)
                        if let url = safeWebURL(thread.url) {
                            Link(tr("Open"), destination: url).buttonStyle(.bordered)
                        }
                    }
                    .controlSize(.small)
                }

                if isGmail {
                    InboxGmailActions(box: box, threadId: thread.id)
                }
            }

            Section {
                ForEach(thread.messages) { msg in
                    VStack(alignment: .leading, spacing: 6) {
                        HStack {
                            Text(msg.from).font(.subheadline).fontWeight(.medium)
                            Spacer()
                            Text(inboxStamp(msg.at)).font(.caption).foregroundStyle(.secondary)
                        }
                        Text(msg.text)
                            .font(.body)
                            .textSelection(.enabled)

                        if isSlack {
                            let reactions = slackMessages.first(where: { $0.id == msg.id })?.reactions ?? []
                            let names = orderedNames(existing: reactions.map(\.name))
                            ScrollView(.horizontal, showsIndicators: false) {
                                HStack(spacing: 6) {
                                    ForEach(names, id: \.self) { name in
                                        let current = reactions.first(where: { $0.name == name })
                                        let glyph = quickEmoji.first(where: { $0.key == name })?.glyph ?? name
                                        let label = current.map { "\(glyph) \($0.count)" } ?? glyph
                                        Button(label) {
                                            box.run {
                                                _ = try await box.api.send("/api/inbox/threads/\(thread.id)/slack", method: "POST", body: [
                                                    "op": "react", "ts": msg.id, "name": name, "on": !(current?.mine == true),
                                                ])
                                                slackRefresh += 1
                                            }
                                        }
                                        .font(.caption)
                                        .padding(.horizontal, 8)
                                        .padding(.vertical, 4)
                                        .background(current?.mine == true ? Color.accentColor.opacity(0.2) : Color.secondary.opacity(0.12))
                                        .clipShape(Capsule())
                                    }
                                }
                            }
                        }

                        if isGmail {
                            HStack(spacing: 12) {
                                Button(tr("Reply")) { edit("reply", msg: msg.id) }
                                Button(tr("Reply all")) { edit("all", msg: msg.id) }
                                Button(tr("Forward")) { edit("forward", msg: msg.id) }
                            }
                            .font(.caption)
                            .buttonStyle(.borderless)
                        }
                    }
                    .padding(.vertical, 4)
                }
            }

            Section {
                if let waits = thread.waits, !waits.isEmpty {
                    Text(waits).font(.subheadline).foregroundStyle(.secondary)
                }
                if let draft = thread.draft {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(tr("Draft")).font(.subheadline).fontWeight(.medium)
                        Text(draft.text).font(.body)
                        if let err = draft.error {
                            Text(err).font(.caption).foregroundStyle(.red)
                        }
                        Button(tr("Discard draft"), role: .destructive) {
                            change(["draft": NSNull()], close: false)
                        }
                        .disabled(draft.state == "sending" || box.busy)
                        .font(.caption)
                    }
                }
                HStack(spacing: 10) {
                    Button(tr("Reply")) { edit("reply") }
                        .buttonStyle(InkButtonStyle(small: true))
                        .disabled(thread.draft?.state == "sending" || box.busy)
                    Button(tr("Draft it for me")) {
                        box.run {
                            _ = try await box.api.send("\(path)/research", method: "POST")
                            try await box.readThread(thread.id)
                        }
                    }
                    .buttonStyle(.bordered)
                    .disabled(box.busy)
                }
                .controlSize(.small)

                VStack(alignment: .leading, spacing: 6) {
                    TextField(tr("Ask the agent"), text: $question, axis: .vertical)
                        .lineLimit(1...4)
                    Button(tr("Open chat")) {
                        let q = question
                        box.run {
                            let raw = try await box.api.send("\(path)/session", method: "POST", body: ["text": q])
                            let session = try JSONDecoder().decode(Mailbox.Session.self, from: raw)
                            question = ""
                            openTask(session.task)
                        }
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.small)
                    .disabled(box.busy)
                }
            }
        }
        .navigationTitle(thread.title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button { box.open(thread.id) } label: { Image(systemName: "arrow.clockwise") }
                    .accessibilityLabel(tr("Refresh"))
            }
        }
        .task(id: "\(isSlack)-\(slackRefresh)") {
            guard isSlack else { return }
            do {
                let res = try await box.read("/api/inbox/threads/\(thread.id)/slack?fresh=1", Mailbox.Slack.self)
                slackMessages = res.messages ?? []
                if let err = res.error { box.error = err }
            } catch is CancellationError {
            } catch {
                box.error = error.localizedDescription
            }
        }
        .sheet(isPresented: $showSnooze) {
            NavigationStack {
                Form {
                    DatePicker(tr("Later"), selection: $snoozeDate, in: Date()..., displayedComponents: [.date, .hourAndMinute])
                        .datePickerStyle(.graphical)
                }
                .navigationTitle(tr("Later"))
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button(tr("Cancel")) { showSnooze = false }
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        Button(tr("Save")) {
                            let ms = snoozeDate.timeIntervalSince1970 * 1000
                            showSnooze = false
                            if ms > Date().timeIntervalSince1970 * 1000 {
                                change(["snoozeUntil": Int64(ms)])
                            } else {
                                box.error = tr("Choose a future time")
                            }
                        }
                    }
                }
            }
            .presentationDetents([.medium, .large])
        }
    }

    private func orderedNames(existing: [String]) -> [String] {
        var out: [String] = []
        var seen = Set<String>()
        for n in existing + quickEmoji.map(\.key) {
            if seen.insert(n).inserted { out.append(n) }
        }
        return out
    }

    private func change(_ fields: [String: Any], close: Bool = true) {
        box.run {
            _ = try await box.api.send(path, method: "POST", body: fields)
            if close { box.openThread = nil }
            else { try await box.readThread(thread.id) }
            await box.load()
        }
    }

    private func edit(_ mode: String, msg: String? = nil) {
        let text = mode == "forward" ? "" : (thread.draft?.text ?? "")
        box.draft = EditMail(source: thread.source, thread: thread.id, body: Mailbox.MailBody(text: text, mode: mode, msg: msg))
    }
}

private struct InboxGmailActions: View {
    @ObservedObject var box: InboxModel
    let threadId: String

    @State private var labels: [Mailbox.Label] = []
    @State private var active: [String]?
    @State private var showLabels = false
    @State private var refresh = 0

    private var path: String { "/api/inbox/threads/\(threadId)" }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let current = active {
                let starred = current.contains("STARRED")
                let trash = current.contains("TRASH")
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        Button(starred ? tr("Unstar") : tr("Star")) {
                            action(starred ? "unstar" : "star", current: current)
                        }
                        Button(tr("Labels")) {
                            box.run {
                                let res = try await box.read("\(path)/labels", Mailbox.Labels.self)
                                labels = res.labels ?? []
                                if let err = res.error { box.error = err }
                                showLabels.toggle()
                            }
                        }
                        Button(trash ? tr("Restore") : tr("Move to trash")) {
                            action(trash ? "untrash" : "trash", current: current)
                        }
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.small)
                }

                if showLabels {
                    ForEach(labels) { label in
                        let has = current.contains(label.id)
                        Button {
                            action("labels", label: label.id, current: current)
                        } label: {
                            HStack {
                                Image(systemName: has ? "checkmark.square.fill" : "square")
                                Text(label.name)
                            }
                            .font(.subheadline)
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
        .task(id: "\(threadId)-\(refresh)") {
            do {
                let mail = try await box.read("\(path)/mail", Mailbox.Mail.self)
                active = mail.labels
                if let err = mail.error { box.error = err }
            } catch is CancellationError {
            } catch {
                box.error = error.localizedDescription
            }
        }
    }

    private func action(_ op: String, label: String? = nil, current: [String]) {
        box.run {
            var args: [String: Any] = ["op": op]
            if let label {
                args[current.contains(label) ? "remove" : "add"] = [label]
            }
            _ = try await box.api.send("\(path)/gmail", method: "POST", body: args)
            refresh += 1
            await box.load()
        }
    }
}

private struct InboxComposerView: View {
    @ObservedObject var box: InboxModel
    let edit: EditMail
    @Environment(\.dismiss) private var dismiss

    @State private var sender = InboxSend()
    @State private var source: String
    @State private var to: String
    @State private var cc: String
    @State private var bcc: String
    @State private var subject: String
    @State private var text: String
    @State private var sendAt: Date?
    @State private var showSchedule = false
    @State private var pickDate = Date().addingTimeInterval(3600)

    init(box: InboxModel, edit: EditMail) {
        self.box = box
        self.edit = edit
        self._source = State(initialValue: edit.source)
        self._to = State(initialValue: edit.body.to ?? "")
        self._cc = State(initialValue: edit.body.cc ?? "")
        self._bcc = State(initialValue: edit.body.bcc ?? "")
        self._subject = State(initialValue: edit.body.subject ?? "")
        self._text = State(initialValue: edit.body.text ?? "")
    }

    private var sources: [Mailbox.Source] { box.data?.sources ?? [] }
    private var mailSources: [Mailbox.Source] { sources.filter { $0.channel == "email" && $0.connector != nil } }
    private var from: Mailbox.Source? { sources.first { $0.id == source } }
    private var fresh: Bool { edit.thread == nil }
    private var isMail: Bool { from?.channel == "email" && from?.connector != nil }
    private var isForward: Bool { edit.body.mode == "forward" }

    private var canSend: Bool {
        let hasText = !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let hasSubject = !subject.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let hasTo = !to.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        return !box.busy && (hasText || isForward || (fresh && hasSubject)) &&
            ((!fresh && !isForward) || hasTo) && text.count <= 20_000
    }

    var body: some View {
        Form {
            if let err = box.error {
                Section { Text(err).font(.footnote).foregroundStyle(.red) }
            }

            Section {
                if fresh {
                    if mailSources.count > 1 {
                        Picker(tr("Inbox"), selection: $source) {
                            ForEach(mailSources) { s in
                                Text(s.title).tag(s.id)
                            }
                        }
                    } else if let from {
                        Text(from.title).font(.caption).foregroundStyle(.secondary)
                    }
                } else {
                    if let from { Text(from.title).font(.caption).foregroundStyle(.secondary) }
                    Text(edit.body.mode == "all" ? tr("Reply all") : edit.body.mode == "forward" ? tr("Forward") : tr("Reply"))
                        .font(.subheadline)
                    if let t = box.openThread { Text(t.title).font(.caption).foregroundStyle(.secondary) }
                }

                if isMail {
                    TextField(fresh || isForward ? tr("To") : tr("Original recipients"), text: $to)
                        .textInputAutocapitalization(.never)
                        .keyboardType(.emailAddress)
                    TextField(tr("Cc"), text: $cc)
                        .textInputAutocapitalization(.never)
                        .keyboardType(.emailAddress)
                    if fresh {
                        TextField(tr("Bcc"), text: $bcc)
                            .textInputAutocapitalization(.never)
                            .keyboardType(.emailAddress)
                        TextField(tr("Subject"), text: $subject)
                    }
                }
            }

            Section(tr("Message")) {
                TextEditor(text: $text)
                    .frame(minHeight: 160)
                if text.count > 20_000 {
                    Text(tr("The message is too long")).font(.caption).foregroundStyle(.red)
                }
            }

            Section {
                if let at = sendAt {
                    HStack {
                        Text(inboxStamp(at.timeIntervalSince1970 * 1000))
                        Spacer()
                        Button(tr("Clear")) { sendAt = nil }
                    }
                }
                Button(tr("Send later")) {
                    pickDate = sendAt ?? Date().addingTimeInterval(3600)
                    showSchedule = true
                }
                if let tid = edit.thread, !isForward {
                    Button(tr("Save draft")) {
                        box.run {
                            _ = try await box.api.send("/api/inbox/threads/\(tid)", method: "POST", body: ["draft": text])
                            try await box.readThread(tid)
                            box.draft = nil
                            dismiss()
                        }
                    }
                    .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || text.count > 20_000 || box.busy)
                }
            }
        }
        .navigationTitle(fresh ? tr("New mail") : tr("Reply"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button(tr("Cancel")) { box.draft = nil; dismiss() }
            }
            ToolbarItem(placement: .confirmationAction) {
                Button(sendAt == nil ? tr("Send") : tr("Schedule##verb")) { sendMail() }
                    .disabled(!canSend)
            }
        }
        .sheet(isPresented: $showSchedule) {
            NavigationStack {
                Form {
                    DatePicker(tr("Send later"), selection: $pickDate, in: Date()..., displayedComponents: [.date, .hourAndMinute])
                        .datePickerStyle(.graphical)
                }
                .navigationTitle(tr("Send later"))
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button(tr("Cancel")) { showSchedule = false }
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        Button(tr("Save")) {
                            sendAt = pickDate
                            showSchedule = false
                        }
                    }
                }
            }
            .presentationDetents([.medium, .large])
        }
    }

    private func sendMail() {
        var body: [String: String] = ["text": text]
        if let mode = edit.body.mode { body["mode"] = mode }
        if let msg = edit.body.msg { body["msg"] = msg }
        if isMail && !to.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { body["to"] = to }
        if isMail && !cc.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { body["cc"] = cc }
        if fresh {
            body["bcc"] = bcc
            body["subject"] = subject
        }
        let whenMs = sendAt.map { $0.timeIntervalSince1970 * 1000 }
        let req = sender.request(source: source, thread: edit.thread, body: body, whenMs: whenMs, zone: TimeZone.current.identifier)
        box.run {
            let raw = try await box.api.send(inboxOutboxPath, method: "POST", body: req, timeout: 60)
            let sent = try JSONDecoder().decode(Mailbox.Sent.self, from: raw).item
            if sent.state == "failed" {
                box.error = sent.error ?? tr("Send failed")
            } else {
                box.openThread = nil
                box.draft = nil
                box.out = [sent] + box.out.filter { $0.id != sent.id }
                await box.load()
                dismiss()
            }
        }
    }
}

private struct InboxCalendarView: View {
    @ObservedObject var box: InboxModel
    @Environment(\.dismiss) private var dismiss

    @State private var day = Date()
    @State private var refresh = 0
    @State private var agenda: Mailbox.Agenda?

    var body: some View {
        List {
            if let err = box.error {
                Section { Text(err).font(.footnote).foregroundStyle(.red) }
            }

            Section {
                DatePicker(tr("Calendar"), selection: $day, displayedComponents: .date)
                HStack {
                    Button(tr("Today")) { day = Date() }
                    Spacer()
                    Button(tr("Refresh")) { refresh += 1 }
                }
                .buttonStyle(.borderless)
            }

            if agenda == nil && box.error == nil {
                Section { SkeletonRows(count: 3) }
            }

            if let agenda {
                let accErrors = agenda.accounts.filter { $0.error != nil }
                if !accErrors.isEmpty {
                    Section {
                        ForEach(accErrors, id: \.account) { a in
                            Text("\(a.account) · \(a.error ?? "")").font(.caption).foregroundStyle(.red)
                        }
                    }
                }
                if agenda.events.isEmpty {
                    Section { Text(tr("No events")).foregroundStyle(.secondary) }
                } else {
                    Section {
                        ForEach(agenda.events) { ev in
                            VStack(alignment: .leading, spacing: 4) {
                                Text(ev.title).fontWeight(.medium)
                                Text(ev.allDay ? tr("All day") : "\(inboxStamp(ev.start)) – \(inboxStamp(ev.end))")
                                    .font(.subheadline)
                                    .foregroundStyle(.secondary)
                                let meta = [ev.account, ev.location].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
                                if !meta.isEmpty {
                                    Text(meta).font(.caption).foregroundStyle(.secondary)
                                }
                                HStack(spacing: 12) {
                                    if let url = safeWebURL(ev.join?.url) {
                                        Link(tr("Join"), destination: url)
                                    }
                                    if let url = safeWebURL(ev.url) {
                                        Link(tr("Open"), destination: url)
                                    }
                                }
                                .font(.caption)
                                .buttonStyle(.borderless)
                            }
                            .padding(.vertical, 2)
                        }
                    }
                }
            }
        }
        .navigationTitle(tr("Calendar"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button(tr("Done")) { dismiss() }
            }
        }
        .task(id: "\(inboxDayString(day))-\(refresh)") {
            agenda = nil
            box.error = nil
            do {
                let path = inboxQueryPath("/api/inbox/calendar", items: [
                    URLQueryItem(name: "day", value: inboxDayString(day)),
                    URLQueryItem(name: "tz", value: TimeZone.current.identifier),
                    URLQueryItem(name: "fresh", value: refresh > 0 ? "1" : "0"),
                ])
                agenda = try await box.read(path, Mailbox.Agenda.self)
            } catch is CancellationError {
            } catch {
                box.error = error.localizedDescription
            }
        }
    }
}

private struct InboxChannelsView: View {
    @ObservedObject var box: InboxModel
    @Environment(\.dismiss) private var dismiss

    @State private var offers: [Mailbox.Connector]?
    @State private var providers: [ProviderUsage] = []
    @State private var rules = ""
    @State private var provider = ""
    @State private var model = ""

    var body: some View {
        let data = box.data
        List {
            if let err = box.error {
                Section { Text(err).font(.footnote).foregroundStyle(.red) }
            }

            if let data {
                Section(tr("Inbox manager")) {
                    Toggle(tr("Inbox manager"), isOn: Binding(
                        get: { data.auto.on },
                        set: { on in
                            box.run {
                                _ = try await box.api.send("/api/inbox/auto", method: "POST", body: ["on": on])
                                await box.load()
                            }
                        }
                    ))
                    .disabled(box.busy)

                    Picker(tr("Provider"), selection: $provider) {
                        Text(tr("Your default provider")).tag("")
                        ForEach(providers) { p in
                            Text(p.name).tag(p.id)
                        }
                    }
                    .onChange(of: provider) { _, _ in model = "" }

                    let models = providers.first(where: { $0.id == provider })?.models ?? []
                    if !models.isEmpty {
                        Picker(tr("Model"), selection: $model) {
                            Text(tr("Default")).tag("")
                            ForEach(models, id: \.self) { m in
                                Text(m).tag(m)
                            }
                        }
                    } else {
                        TextField(tr("Model"), text: $model)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                    }

                    Button(tr("Save model")) {
                        box.run {
                            _ = try await box.api.send("/api/inbox/auto", method: "POST", body: ["provider": provider, "model": model])
                            await box.load()
                        }
                    }
                    .disabled(box.busy)
                }

                Section(tr("Sorting rules")) {
                    TextEditor(text: $rules)
                        .frame(minHeight: 100)
                    Button(tr("Save rules")) {
                        box.run {
                            _ = try await box.api.send("/api/inbox/rules", method: "POST", body: ["rules": rules])
                            await box.load()
                        }
                    }
                    .disabled(box.busy)
                }

                Section {
                    Button(tr("Sync now")) {
                        box.run {
                            _ = try await box.api.send("/api/inbox/sync", method: "POST", timeout: 60)
                            await box.load()
                        }
                    }
                    .disabled(box.busy)
                }

                ForEach(data.sources) { source in
                    InboxChannelSection(box: box, source: source)
                }

                Section(tr("Add channel")) {
                    if let offers {
                        if offers.isEmpty {
                            Text(tr("No Gmail or Slack connector to add.")).foregroundStyle(.secondary)
                        } else {
                            ForEach(offers, id: \.connector) { offer in
                                Button(offer.label) {
                                    box.run {
                                        _ = try await box.api.send("/api/inbox/sources", method: "POST", body: [
                                            "connector": offer.connector,
                                            "account": offer.account,
                                            "label": offer.label,
                                            "channel": offer.channel,
                                        ])
                                        await box.load()
                                    }
                                }
                                .disabled(box.busy)
                            }
                        }
                    } else if box.error == nil {
                        SkeletonRows(count: 2)
                    }
                }
            } else {
                Section { SkeletonRows(count: 3) }
            }
        }
        .navigationTitle(tr("Channels and style"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button(tr("Done")) { dismiss() }
            }
        }
        .onAppear {
            if let d = box.data {
                rules = d.rules
                provider = d.auto.provider ?? ""
                model = d.auto.model ?? ""
            }
        }
        .task(id: box.data?.sources.map(\.id).joined(separator: ",") ?? "") {
            if box.data == nil { await box.load() }
            if let d = box.data {
                rules = d.rules
                provider = d.auto.provider ?? ""
                model = d.auto.model ?? ""
            }
            do {
                offers = try await box.read("/api/inbox/connectors", Mailbox.Connectors.self).connectors
                providers = try await box.api.providers()
            } catch is CancellationError {
            } catch {
                box.error = error.localizedDescription
            }
        }
    }
}

private struct InboxChannelSection: View {
    @ObservedObject var box: InboxModel
    let source: Mailbox.Source

    @State private var label: String
    @State private var level: Int
    @State private var style: String
    @State private var confirmRemove = false

    private var path: String { "/api/inbox/sources/\(source.id)" }

    init(box: InboxModel, source: Mailbox.Source) {
        self.box = box
        self.source = source
        self._label = State(initialValue: source.label ?? "")
        self._level = State(initialValue: source.level)
        self._style = State(initialValue: source.style?.text ?? "")
    }

    var body: some View {
        Section(source.account) {
            if let at = source.sync?.at {
                Text(inboxStamp(at)).font(.caption).foregroundStyle(.secondary)
            }
            if let err = source.sync?.error {
                Text(err).font(.caption).foregroundStyle(.red)
            }
            TextField(tr("Name"), text: $label)
            Picker(tr("Level"), selection: $level) {
                ForEach(Array(Mailbox.levels.enumerated()), id: \.offset) { idx, name in
                    Text(tr(name)).tag(idx)
                }
            }
            if source.styleState == "studying" {
                SkeletonRows(count: 2)
            }
            if let err = source.styleError {
                Text(err).font(.caption).foregroundStyle(.red)
            }
            VStack(alignment: .leading, spacing: 4) {
                Text(tr("Writing style")).font(.caption).foregroundStyle(.secondary)
                TextEditor(text: $style).frame(minHeight: 80)
            }
            HStack(spacing: 12) {
                Button(tr("Save")) {
                    box.run {
                        var changes: [String: Any] = ["label": label, "level": level]
                        let trimmed = style.trimmingCharacters(in: .whitespacesAndNewlines)
                        if style != (source.style?.text ?? "") && !trimmed.isEmpty {
                            changes["style"] = style
                        }
                        _ = try await box.api.send(path, method: "POST", body: changes)
                        await box.load()
                    }
                }
                Button(tr("Study again")) {
                    box.run {
                        _ = try await box.api.send("\(path)/study", method: "POST")
                        await box.load()
                    }
                }
                Button(tr("Remove channel"), role: .destructive) {
                    confirmRemove = true
                }
            }
            .buttonStyle(.borderless)
            .font(.subheadline)
            .disabled(box.busy)
        }
        .onChange(of: source.label) { _, v in label = v ?? "" }
        .onChange(of: source.level) { _, v in level = v }
        .onChange(of: source.style?.text) { _, v in style = v ?? "" }
        .confirmationDialog(source.title, isPresented: $confirmRemove, titleVisibility: .visible) {
            Button(tr("Remove"), role: .destructive) {
                box.run {
                    _ = try await box.api.send(path, method: "DELETE")
                    await box.load()
                }
            }
            Button(tr("Cancel"), role: .cancel) {}
        } message: {
            Text(tr("Remove this channel and all its conversations from Taskdesk?"))
        }
    }
}
