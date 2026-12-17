import SwiftUI

// Only read while the sheet is open. Files, diffs and terminal data stay out of the chat cache.
private struct PanelData: Decodable {
    struct Context: Decodable { let used: Int?; let capacity: Int? }
    struct Output: Decodable { let url: String; let label: String }
    struct Connector: Decodable { let name: String; let status: String }
    struct Agent: Decodable { let description: String; let status: String }
    let brief: String?
    let context: Context?
    let outputs: [Output]
    let connectors: [Connector]
    let subagents: [Agent]
}

struct ChatDetails: View {
    let api: API
    let chat: TaskItem
    let own: Bool
    let developer: Bool
    let place: String
    @Environment(\.dismiss) private var dismiss
    @State private var panel: PanelData?
    @State private var branch: String?
    @State private var problem: String?
    @State private var busy = false
    @State private var refreshing = false
    @State private var editingJob: TaskItem.Workflow.Job?
    @State private var deletion: String?
    private var local: Bool { chat.incognito != true && (chat.place ?? "mac") == "mac" }

    var body: some View {
        NavigationStack {
            List {
                if let problem {
                    Section {
                        Text(problem).foregroundStyle(.red)
                        Button(tr("Retry")) { Task { await load() } }
                    }
                }
                if developer {
                    Section(tr("Environment")) {
                        Text(place)
                        Text(chat.cwd).font(.caption.monospaced()).textSelection(.enabled)
                        if let branch { Text(branch) }
                    }
                }
                Section(tr("Brief")) {
                    if let brief = panel?.brief { Markdown(text: brief) }
                    if refreshing || (panel == nil && problem == nil) { SkeletonRows(count: 1) }
                    else { Button(tr("Refresh brief")) { Task { await refreshBrief() } }.disabled(busy) }
                }
                Section {
                    if developer && own && local {
                        destination("files", tr("Files"))
                        destination("changes", tr("Changes"))
                    }
                    destination("linear", tr("Linear issues"))
                    destination("published", tr("Published pages"))
                }
                if let panel { overview(panel) }
                if own, let jobs = chat.workflow?.jobs, !jobs.isEmpty { scheduleRows(jobs) }
            }
            .navigationTitle(tr("Chat details"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button(tr("Done")) { dismiss() } } }
            .task { await load() }
            .refreshable { await load() }
            .confirmationDialog(deletion == "" ? tr("End all schedules?") : tr("Delete schedule?"),
                isPresented: Binding(get: { deletion != nil }, set: { if !$0 { deletion = nil } }),
                titleVisibility: .visible, presenting: deletion) { id in
                Button(tr("Delete"), role: .destructive) {
                    change("unschedule", id.isEmpty ? [:] : ["jobId": id])
                }
            }
            .sheet(item: Binding(
                get: { editingJob.flatMap { j in j.id.map { EditJobItem(id: $0, cron: j.cron) } } },
                set: { if $0 == nil { editingJob = nil } }
            )) { item in
                RepeatPickerSheet(initial: RepeatSchedule.fromCron(item.cron), edit: true) { picked in
                    if let cron = picked.toCron(), cron != item.cron {
                        change("schedule-time", ["jobId": item.id, "cron": cron, "tz": TimeZone.current.identifier])
                    }
                }
            }
        }
    }

    private struct EditJobItem: Identifiable { let id: String; let cron: String }

    private func destination(_ page: String, _ title: String) -> some View {
        NavigationLink(title) { DetailPage(api: api, id: chat.id, page: page, title: title) }
    }

    @ViewBuilder private func overview(_ panel: PanelData) -> some View {
        if let context = panel.context {
            Section(tr("Context used")) {
                Text((context.used?.formatted() ?? "—") + " / " + (context.capacity?.formatted() ?? "—"))
            }
        }
        if !panel.outputs.isEmpty {
            Section(tr("Outputs")) {
                ForEach(panel.outputs, id: \.url) { output in
                    if let url = URL(string: output.url) { Link(output.label, destination: url) }
                }
            }
        }
        if !panel.connectors.isEmpty {
            Section(tr("Connectors")) {
                ForEach(panel.connectors, id: \.name) { row in LabeledContent(row.name, value: row.status) }
            }
        }
        if !panel.subagents.isEmpty {
            Section(tr("Subagents")) {
                ForEach(panel.subagents.indices, id: \.self) { i in
                    let row = panel.subagents[i]
                    LabeledContent(row.description, value: row.status)
                }
            }
        }
    }

    @ViewBuilder private func scheduleRows(_ jobs: [TaskItem.Workflow.Job]) -> some View {
        Section(tr("Scheduled")) {
            ForEach(jobs.indices, id: \.self) { i in
                let job = jobs[i]
                if let id = job.id {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(job.title ?? job.about ?? job.prompt ?? job.cron).lineLimit(3)
                        Text(RepeatSchedule.cronWords(job.cron)).font(.caption).foregroundStyle(Palette.inkMuted)
                        HStack {
                            Button(tr("Run now")) { change("run-job", ["jobId": id]) }
                                .disabled(busy || chat.busy || chat.status == "working")
                            Spacer()
                            Button(job.paused == nil ? tr("Pause") : tr("Resume")) {
                                change(job.paused == nil ? "pause-job" : "resume-job", ["jobId": id])
                            }.disabled(busy)
                            Spacer()
                            Button(tr("Edit schedule")) { editingJob = job }.disabled(busy)
                            Spacer()
                            Button(tr("Delete"), role: .destructive) { deletion = id }.disabled(busy)
                        }.buttonStyle(.borderless).font(.footnote)
                    }
                }
            }
            if jobs.count > 1 { Button(tr("End all schedules"), role: .destructive) { deletion = "" }.disabled(busy) }
        }
    }

    private func change(_ name: String, _ body: [String: Any]) {
        busy = true
        Task {
            defer { busy = false }
            do { try await api.action(chat.id, name, body: body); dismiss() }
            catch { problem = error.localizedDescription }
        }
    }

    private func load() async {
        struct Info: Decodable { let branch: String? }
        problem = nil
        do {
            panel = try JSONDecoder().decode(PanelData.self, from: await api.send("/api/tasks/\(chat.id)/panel"))
            if developer && local {
                branch = try JSONDecoder().decode(Info.self, from: await api.send("/api/tasks/\(chat.id)/info")).branch
            }
        } catch { if !Task.isCancelled { problem = error.localizedDescription } }
    }

    private func refreshBrief() async {
        refreshing = true
        defer { refreshing = false }
        do {
            let previous = panel?.brief
            try await api.action(chat.id, "brief")
            for _ in 0..<6 {
                try await Task.sleep(for: .seconds(2))
                panel = try JSONDecoder().decode(PanelData.self, from: await api.send("/api/tasks/\(chat.id)/panel"))
                if panel?.brief != previous { break }
            }
        } catch { if !Task.isCancelled { problem = error.localizedDescription } }
    }
}

private struct DetailPage: View {
    struct Result: Decodable {
        struct Entry: Decodable { let name: String; let dir: Bool }
        struct Change: Decodable { let path: String; let status: String }
        struct Item: Decodable {
            struct Status: Decodable { let name: String }
            let identifier: String?
            let title: String
            let url: String
            let state: Status?
        }
        let entries: [Entry]?
        let more: Bool?
        let text: String?
        let repo: Bool?
        let files: [Change]?
        let diff: String?
        let cut: Bool?
        let issues: [Item]?
        let pages: [Item]?
        let error: String?
    }

    let api: API
    let id: String
    let page: String
    let title: String
    var path = ""
    @State private var data: Result?
    @State private var problem: String?

    var body: some View {
        List {
            if let problem {
                Text(problem).foregroundStyle(.red)
                Button(tr("Retry")) { Task { await load() } }
            } else if let data { rows(data) }
            else { SkeletonRows(count: 4) }
        }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .task(id: path) { await load() }
        .refreshable { await load() }
    }

    @ViewBuilder private func rows(_ data: Result) -> some View {
        switch page {
        case "files":
            if let entries = data.entries {
                if entries.isEmpty { Text(tr("Empty folder")) }
                ForEach(entries, id: \.name) { entry in
                    NavigationLink {
                        DetailPage(api: api, id: id, page: page, title: entry.name, path: path.isEmpty ? entry.name : path + "/" + entry.name)
                    } label: { Label(entry.name, systemImage: entry.dir ? "folder" : "doc") }
                }
                if data.more == true { Text(tr("Only part of this folder is shown.")) }
            } else { Text(data.text ?? tr("This file is binary or too large.")).font(.caption.monospaced()).textSelection(.enabled) }
        case "changes":
            if data.files?.isEmpty == true { Text(data.repo == true ? tr("No changes") : tr("Not a Git repository")) }
            ForEach(data.files ?? [], id: \.path) { file in Text(file.status + "  " + file.path).font(.caption.monospaced()) }
            if let diff = data.diff, !diff.isEmpty { Text(diff).font(.caption.monospaced()).textSelection(.enabled) }
            if data.cut == true { Text(tr("Only part of the diff is shown.")) }
        default:
            let items = data.issues ?? data.pages ?? []
            if items.isEmpty {
                if page == "linear" { Text(data.error == nil ? tr("No Linear issues") : tr("Linear is unavailable.")) }
                else { Text(tr("No published pages")) }
            }
            ForEach(items, id: \.url) { item in
                if let url = URL(string: item.url), url.scheme == "https" {
                    Link([item.identifier, item.title, item.state?.name].compactMap { $0 }.joined(separator: " · "), destination: url)
                }
            }
        }
    }

    private func load() async {
        problem = nil
        let query = path.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""
        let url: String
        switch page {
        case "files": url = "/api/tasks/\(id)/files?path=" + query
        case "changes": url = "/api/tasks/\(id)/changes"
        case "linear": url = "/api/tasks/\(id)/linear"
        default: url = "/api/tasks/\(id)/published"
        }
        do { data = try JSONDecoder().decode(Result.self, from: await api.send(url)) }
        catch { if !Task.isCancelled { problem = error.localizedDescription } }
    }
}
