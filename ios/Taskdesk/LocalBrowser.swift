import SwiftUI
import UIKit
import WebKit

// The preview on the phone: the pages an agent opened "in the preview next to the chat" (`ui` open_artifact). The
// server keeps them on the task (`previews`, newest first; server/store.ts addPreview); the desktop app shows them in
// its pane (web/Artifact.tsx, web/PreviewList.tsx). Here a toolbar button in the chat opens them: on two pages (the
// open iPhone Duo, an iPad) in the right page next to the chat (`PreviewPane`, like the desktop app's pane), else full
// screen (`PreviewsSheet`): the list of the pages and the task's dev servers (`PreviewsList`), a single page at once.
// A page the agent opens while the chat is open shows beside it at once on two pages, else as a banner over the chat
// (TaskDetailView).
//
// Where a page can load from the phone (`PreviewLink.resolve`, tested in PreviewLinkTests):
// - `/preview/<token>/…`: a task's files Taskdesk serves itself (server/preview.ts). The web view asks for them at
//   `taskdesk-preview://task/preview/…` and `PreviewScheme` fetches each one (the page, its pictures, scripts and
//   relative links) through the app's own connection: the bearer token, and on the Taskdesk network the node's proxy
//   with its per-start secret (MeshNet.swift), so they load over Tailscale and the Taskdesk network alike. The
//   server's headers (the sandbox CSP) come along; the phone listener checks the person may read the task.
// - an https page (a tailnet host, claude.ai): straight in the web view.
// - localhost / 127.0.0.1: runs on the person's computer, out of the phone's reach: a note.
// - a share link (`taskdesk://netshare/<id>`, `/s/<id>/…`; NetLinks.swift, the web's netlinks.ts): `ShareScheme` loads
//   it at `taskdesk-share://<id>/…` (an origin of its own per share) from the server's `/s/<id>/…` through the app's
//   connection. On the Taskdesk network a page of the server on another port is shared first (`POST
//   /api/mesh/shares`), and any other page of the server gets a note: the phone reaches only the server's Taskdesk.
//   `NetOpen` opens these from anywhere (a deep link, a card's or a message's link).

extension EnvironmentValues {
    /// Set where the screen shows two pages (the open iPhone Duo, an iPad; TaskListView): the open task's previews
    /// show on the right page next to the chat instead of full screen. The value is the page to open (its url; nil:
    /// the only page, or the list of several).
    @Entry var previewBeside: ((String?) -> Void)? = nil
}

struct TaskPreview: Codable, Equatable, Hashable {
    var url: String
    var label: String
    var at: Double
    /// A file preview's file or folder on the server (server/tools.ts `sourcePath`); older servers leave it out.
    var path: String?

    init(url: String, label: String, at: Double, path: String? = nil) { self.url = url; self.label = label; self.at = at; self.path = path }
    private enum CodingKeys: String, CodingKey { case url, label, at, path }
    /// Lenient: a row without a label or time still reads (a bad row must never fail the whole task list).
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        url = try c.decode(String.self, forKey: .url)
        label = (try? c.decodeIfPresent(String.self, forKey: .label)) ?? ""
        at = (try? c.decodeIfPresent(Double.self, forKey: .at)) ?? 0
        path = try? c.decodeIfPresent(String.self, forKey: .path)
    }
}

/// Which of a task's pages the person has not opened yet on this phone (#1413): the agent's newest page, until it is
/// opened (from the chat's "Open preview" row, the Preview button, a link or beside the chat). Kept on this device per
/// task as the time of the newest page opened; pages from before this app version count as seen (`since`), so old
/// tasks do not all light up at once. Pure parts tested in PreviewSeenTests.
enum PreviewSeen {
    /// The newest page when it is newer than the one opened last (and than `since`), else nil.
    static func unseen(_ previews: [TaskPreview], seen: Double?, since: Double) -> TaskPreview? {
        guard let p = previews.first, p.at > max(seen ?? 0, since) else { return nil }
        return p
    }

    private static let sinceKey = "previewSeenSince"
    private static func key(_ task: String) -> String { "previewSeen." + task }

    /// When this phone first tracked previews (set once).
    static var since: Double {
        let d = UserDefaults.standard
        // `double`: also a launch argument (`-previewSeenSince 0`, the screenshots: every demo page is new).
        if d.object(forKey: sinceKey) != nil { return d.double(forKey: sinceKey) }
        let now = Date().timeIntervalSince1970 * 1000
        d.set(now, forKey: sinceKey)
        return now
    }

    static func seen(_ task: String) -> Double? {
        let d = UserDefaults.standard
        return d.object(forKey: key(task)) == nil ? nil : d.double(forKey: key(task))
    }

    /// A page of the task was opened: its time counts as seen (never back to an older one).
    static func mark(_ task: String, at: Double) {
        guard at > (seen(task) ?? 0) else { return }
        UserDefaults.standard.set(at, forKey: key(task))
    }
}

/// A link tapped in the chat or on a card (#1413). A path on the server (`/home/…/index.html`, `file://…`, `~/…`) does
/// not open on the phone: when it is one of the task's previews (same path, the folder's index.html, else the same
/// file name) that preview opens, else a short note says so. Anything else goes the usual way. Tested in PreviewSeenTests.
enum PreviewTap: Equatable {
    case open(TaskPreview)
    case serverFile
    case other

    static let note = "This file is on the server; ask the agent to open it in the local browser."

    static func of(_ raw: String, previews: [TaskPreview]) -> PreviewTap {
        let s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        // A link to one of the task's own pages (`/local-browser/<token>/…` or legacy `/preview/<token>/…`).
        if s.hasPrefix("/local-browser/") || s.hasPrefix("/preview/") { return previews.first { $0.url == s }.map { .open($0) } ?? .other }
        guard let path = serverPath(s) else { return .other }
        return match(path, previews).map { .open($0) } ?? .serverFile
    }

    /// The path a link names on the server, or nil for anything else (a web page, mailto:, a relative link).
    static func serverPath(_ s: String) -> String? {
        var p: String
        if s.lowercased().hasPrefix("file://") {
            p = String(s.dropFirst("file://".count))
            if p.lowercased().hasPrefix("localhost/") { p = String(p.dropFirst("localhost".count)) }
        } else if s.hasPrefix("~/") || (s.hasPrefix("/") && !s.hasPrefix("//")) {
            p = s
        } else { return nil }
        p = p.removingPercentEncoding ?? p
        return p.count > 1 ? p : nil
    }

    /// The task's page for a server path: the same file, a folder's index.html, else the same file name (newest first).
    static func match(_ path: String, _ previews: [TaskPreview]) -> TaskPreview? {
        func trim(_ s: String) -> String { s.count > 1 && s.hasSuffix("/") ? String(s.dropLast()) : s }
        let want = trim(path)
        // `~/x` from the agent: the same file as `/home/<user>/x` on the server.
        func same(_ a: String, _ b: String) -> Bool { a == b || (b.hasPrefix("~/") && a.hasSuffix(String(b.dropFirst(1)))) }
        if let p = previews.first(where: { $0.path.map { same(trim($0), want) } ?? false }) { return p }
        if let p = previews.first(where: { $0.path.map { same(trim($0) + "/index.html", want) } ?? false }) { return p }
        let name = base(want)
        guard !name.isEmpty else { return nil }
        return previews.first { p in
            if let f = p.path, base(trim(f)) == name { return true }
            if (p.url.hasPrefix("/local-browser/") || p.url.hasPrefix("/preview/")), base(trim(p.url)).removingPercentEncoding == name { return true }
            return p.label.trimmingCharacters(in: .whitespaces) == name
        }
    }

    private static func base(_ s: String) -> String { s.split(separator: "/").last.map(String.init) ?? "" }
}

enum PreviewLink: Equatable {
    /// Loads in the web view.
    case web(URL)
    /// Cannot load on the phone: why, in words.
    case note(String)
    /// Taskdesk network: a page of the server on this port; it is shared first (`API.shareMeshPort`), then the share
    /// opens at `path`.
    case port(Int, String)

    static let onComputer = "This page runs on your computer, which the phone cannot reach. Open it there."
    static let unknown = "This page cannot open here. Open it on your computer."
    static let serverPage = "This page runs on the server. Open it in the desktop app, or in a browser on the server's network."

    /// Where `raw` loads from the phone. `paired`: the app has a server (its files and shares come through
    /// `PreviewScheme` and `ShareScheme`). `net`: the pairing (NetLinks: the Taskdesk network, the server's names).
    static func resolve(_ raw: String, paired: Bool, net: NetCtx = .none) -> PreviewLink {
        let s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        switch NetLinks.route(s, net) {
        case let .share(id, path):
            guard paired, let u = ShareScheme.url(id: id, path: path) else { return .note(unknown) }
            return .web(u)
        case let .localBrowser(path):
            guard paired, let u = PreviewScheme.url(path) else { return .note(unknown) }
            return .web(u)
        case let .port(port, path):
            return paired ? .port(port, path) : .note(unknown)
        case .server:
            return .note(serverPage)
        case .web:
            break
        }
        guard let u = URL(string: s), let scheme = u.scheme?.lowercased(), scheme == "https" || scheme == "http",
              let host = u.host?.lowercased(), !host.isEmpty else { return .note(unknown) }
        if isLocal(host) { return .note(onComputer) }
        return .web(u)
    }

    /// The person's own computer: loopback names and addresses.
    static func isLocal(_ host: String) -> Bool {
        let h = host.trimmingCharacters(in: CharacterSet(charactersIn: "[]"))
        return h == "localhost" || h.hasSuffix(".localhost") || h == "::1" || h == "0.0.0.0" || h.hasPrefix("127.")
    }

    /// What a row says: the agent's label, else the page's host and path (web/previews.ts previewName).
    static func name(url: String, label: String) -> String {
        let l = label.trimmingCharacters(in: .whitespacesAndNewlines)
        if !l.isEmpty { return l }
        return detail(url)
    }

    /// The second line of a row: the host (first part) and path, or the file's name for a Taskdesk file preview.
    static func detail(_ url: String) -> String {
        if case .share = NetLinks.route(url, .none) { return "Shared page" }
        if url.hasPrefix("/local-browser/") || url.hasPrefix("/preview/") {
            let parts = url.split(separator: "/", omittingEmptySubsequences: true)
            let file = parts.count > 2 ? parts[2...].joined(separator: "/") : ""
            return file.isEmpty ? "Files of this chat" : (file.removingPercentEncoding ?? file)
        }
        guard let u = URLComponents(string: url), let host = u.host else { return url }
        let short = host.split(separator: ".").first.map(String.init) ?? host
        return "\(short)\(u.port.map { ":\($0)" } ?? "")\(u.path == "/" ? "" : u.path)"
    }

    /// How long ago, short: now, 5 min, 2 h, 3 d (web/previews.ts previewAgo).
    static func ago(_ at: Double, now: Double) -> String {
        let m = Int(((now - at) / 60_000).rounded())
        if m < 1 { return "now" }
        if m < 60 { return "\(m) min" }
        let h = Int((Double(m) / 60).rounded())
        return h < 24 ? "\(h) h" : "\(Int((Double(h) / 24).rounded())) d"
    }

    /// `ago` in the app's language (`ago` itself stays English: PicksTests checks it).
    static func agoShown(_ at: Double, now: Double) -> String {
        let m = Int(((now - at) / 60_000).rounded())
        if m < 1 { return tr("now") }
        if m < 60 { return tr("{n} min", ["n": m]) }
        let h = Int((Double(m) / 60).rounded())
        return h < 24 ? tr("{n} h", ["n": h]) : tr("{n} d", ["n": Int((Double(h) / 24).rounded())])
    }

    /// `detail` in the app's language (only its fixed text changes).
    static func detailShown(_ url: String) -> String {
        let d = detail(url)
        if d == "Shared page", case .share = NetLinks.route(url, .none) { return tr("Shared page") }
        return (url.hasPrefix("/local-browser/") || url.hasPrefix("/preview/")) && d == "Files of this chat" ? tr("Files of this chat") : d
    }

    /// A `.note`'s reason in the app's language (the notes stay English: PicksTests compares them).
    static func noteShown(_ why: String) -> String {
        switch why {
        case onComputer: return tr("This page runs on your computer, which the phone cannot reach. Open it there.")
        case unknown: return tr("This page cannot open here. Open it on your computer.")
        case serverPage: return tr("This page runs on the server. Open it in the desktop app, or in a browser on the server's network.")
        default: return why
        }
    }
}

// MARK: - The sheet, the pane beside the chat

/// Full screen (one page: an iPhone, the closed Duo): the list of the task's pages (newest first) and its dev servers,
/// which opens one. A single page (or the page named in `start`) shows at once, with the list one step back.
struct PreviewsSheet: View {
    let previews: [TaskPreview]
    let api: API?
    /// The task, for its dev servers (nil: no Dev servers section).
    var taskId: String? = nil
    /// The page to show at once (its url; the list stays one step back); nil: the only page, or the list.
    var start: String? = nil
    @Environment(\.dismiss) private var dismiss
    @State private var path: [TaskPreview]

    init(previews: [TaskPreview], api: API?, taskId: String? = nil, start: String? = nil) {
        self.previews = previews
        self.api = api
        self.taskId = taskId
        self.start = start
        var first: [TaskPreview] = []
        if let start, let p = previews.first(where: { $0.url == start }) { first = [p] }
        else if previews.count == 1, let p = previews.first { first = [p] }
        #if DEBUG
        // Screenshots: `-demoPreviewPage <n>` opens the n-th page of the list at once.
        if previews.count > 1, let n = Int(UserDefaults.standard.string(forKey: "demoPreviewPage") ?? ""), previews.indices.contains(n) { first = [previews[n]] }
        #endif
        _path = State(initialValue: first)
    }

    var body: some View {
        NavigationStack(path: $path) {
            PreviewsList(previews: previews, api: api, taskId: taskId) { p in path.append(p) }
                .navigationTitle(tr("Local browser"))
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button { dismiss() } label: { Label(tr("Close"), systemImage: "xmark") }.keyboardShortcut(.cancelAction)
                    }
                }
                .navigationDestination(for: TaskPreview.self) { p in PreviewPage(preview: p, api: api, close: { dismiss() }, taskId: taskId) }
        }
    }
}

/// The list of a task's pages (newest first; the newest 8, then Show more adds 8 at a time) and, below them, its dev
/// servers (web/PreviewList.tsx): each with its state, Start, or Restart and Stop; a running one opens in the preview
/// like a page. The servers load again every 5 s while the list shows. The sheet and the pane beside the chat share it.
struct PreviewsList: View {
    let previews: [TaskPreview]
    let api: API?
    let taskId: String?
    var open: (TaskPreview) -> Void
    @State private var shown = PreviewsList.step
    @State private var servers: [DevServer] = []
    /// The first answer for the dev servers came (or failed): until then the list shimmers, not "No previews".
    @State private var serversLoaded = false
    @State private var busy: [String: String] = [:]
    @State private var failed: [String: String] = [:]
    @Environment(\.scenePhase) private var phase

    static let step = 8

    var body: some View {
        if previews.isEmpty && servers.isEmpty && !serversLoaded && api != nil && taskId != nil {
            List { Section { SkeletonRows(count: 3) } }
                .task(id: taskId) { await poll() }
        } else if previews.isEmpty && servers.isEmpty {
            ContentUnavailableView(tr("No pages yet"), systemImage: "macwindow", description: Text(tr("Pages the agent opens show here.")))
                .task(id: taskId) { await poll() }
        } else {
            List {
                if !previews.isEmpty {
                    Section {
                        ForEach(previews.prefix(shown), id: \.self) { p in
                            Button { open(p) } label: { PreviewRow(preview: p, api: api) }
                                .foregroundStyle(Palette.ink)
                        }
                        if previews.count > shown {
                            Button(tr("Show more")) { shown += PreviewsList.step }
                                .font(.subheadline)
                        }
                    } header: {
                        if !servers.isEmpty { Text(tr("Pages")) }
                    }
                }
                if !servers.isEmpty {
                    Section(tr("Dev servers")) {
                        ForEach(servers) { s in serverRow(s) }
                    }
                }
            }
            .task(id: taskId) { await poll() }
        }
    }

    private func serverRow(_ s: DevServer) -> some View {
        let doing = busy[s.name]
        return VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 12) {
                Circle().fill(s.running ? Palette.live : Palette.inkFaint).frame(width: 8, height: 8).frame(width: 24)
                    .accessibilityLabel(s.running ? tr("Running") : tr("Stopped"))
                Button {
                    if s.running, let u = s.url { open(TaskPreview(url: u, label: s.name, at: Date().timeIntervalSince1970 * 1000)) }
                } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(s.name).font(.body).foregroundStyle(Palette.ink).lineLimit(1)
                        Text(s.running ? (s.port.map { ":\($0)" } ?? s.url ?? "") : tr("Stopped")) // i18n-ignore: a port
                            .font(.caption).foregroundStyle(Palette.inkFaint).lineLimit(1).truncationMode(.middle).monospacedDigit()
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(!s.running || s.url == nil)
                if doing != nil {
                    ShimmerMark()
                } else if s.running {
                    Button(tr("Restart")) { run(s, "restart") }.buttonStyle(.bordered).controlSize(.small)
                    Button(tr("Stop")) { run(s, "stop") }.buttonStyle(.borderless).controlSize(.small)
                } else {
                    Button(tr("Start")) { run(s, "start") }.buttonStyle(.bordered).controlSize(.small).disabled(!s.configured)
                }
            }
            if let e = failed[s.name] {
                Text(e).font(.caption).foregroundStyle(Palette.danger).lineLimit(3)
            }
        }
        .padding(.vertical, 2)
    }

    /// The dev servers now, then again every 5 s while the list shows and the app is in front.
    private func poll() async {
        while !Task.isCancelled {
            if phase == .active { await load() }
            try? await Task.sleep(nanoseconds: 5_000_000_000)
        }
    }

    private func load() async {
        guard let api, let taskId else { return }
        defer { serversLoaded = true }
        guard let list = try? await api.devServers(taskId) else { return }
        servers = list.servers.filter { $0.configured || $0.running }
    }

    private func run(_ s: DevServer, _ action: String) {
        guard let api, let taskId, busy[s.name] == nil else { return }
        busy[s.name] = action
        failed[s.name] = nil
        Task {
            do {
                let r = try await api.devServer(taskId, s.name, action)
                if action != "stop" {
                    if !r.ok { failed[s.name] = r.error ?? tr("The server did not start.") }
                    else if let u = r.url { open(TaskPreview(url: u, label: s.name, at: Date().timeIntervalSince1970 * 1000)) }
                }
            } catch {
                failed[s.name] = error.localizedDescription
            }
            busy[s.name] = nil
            await load()
        }
    }
}

/// Two pages (the open iPhone Duo, an iPad): the right page next to the chat, like the desktop app's pane. Its own
/// head and buttons, no navigation bar (the split view's detail column does not reliably show one; LiveBrowserView
/// does the same). It follows the task's list live: a page the agent opens later shows here at once.
struct PreviewPane: View {
    @EnvironmentObject var store: Store
    let taskId: String
    /// The page to show first (its url); nil: the newest when there is one, else the list.
    let start: String?
    var onClose: () -> Void
    @State private var open: TaskPreview?
    @State private var list = false

    private var previews: [TaskPreview] { store.task(taskId)?.effectiveLocalBrowserPages ?? [] }

    var body: some View {
        Group {
            if !list, let p = open ?? pick(start) {
                PreviewPage(preview: p, api: store.api, close: onClose, taskId: taskId, inline: true, back: { list = true })
                    .id(p)
            } else {
                VStack(spacing: 0) {
                    PreviewHead(title: tr("Local browser"), back: nil, close: onClose) { EmptyView() }
                    Divider()
                    PreviewsList(previews: previews, api: store.api, taskId: taskId) { p in open = p; list = false }
                        .listStyle(.insetGrouped)
                }
            }
        }
        .background(Palette.bg)
        // A new `start` (the agent opened another page): that one.
        .onChange(of: start) { _, s in open = pick(s); list = false }
    }

    /// The page named (else the newest); with no name, the only page (several: the list).
    private func pick(_ url: String?) -> TaskPreview? {
        if let url { return previews.first { $0.url == url } ?? previews.first }
        return previews.count == 1 ? previews.first : nil
    }
}

/// Pinned at the bottom of the chat, right above the cards and the reply box, while the agent's newest page has not
/// been opened on this phone (#1413): it stays until it is opened, also when the person comes to the chat later (a
/// notification, the list, after the background). Open preview shows it full screen (beside the chat on two pages).
struct PreviewPending: View {
    let preview: TaskPreview
    var open: () -> Void

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: "macwindow").foregroundStyle(Palette.info)
            VStack(alignment: .leading, spacing: 1) {
                Text(tr("New in the local browser")).font(.caption).foregroundStyle(Palette.inkMuted)
                Text(PreviewLink.name(url: preview.url, label: preview.label)).font(.subheadline.weight(.semibold))
                    .foregroundStyle(Palette.ink).lineLimit(1).truncationMode(.middle)
            }
            Spacer(minLength: 6)
            Button(tr("Open local browser"), action: open)
                .font(.subheadline.weight(.semibold)).foregroundStyle(Palette.onInk)
                .padding(.horizontal, 14).frame(height: 32)
                .background(Palette.ink, in: Capsule())
        }
        .padding(.leading, 12).padding(.trailing, 10).padding(.vertical, 8)
        .background(Palette.infoSoft, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Palette.line))
        .contentShape(Rectangle())
        .onTapGesture(perform: open)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityAction(named: tr("Open local browser"), open)
    }
}

/// The chat's Preview button, in the topic line under the top bar: always in sight (the system's bar folds its
/// buttons into ⋯ where it has no room, the Duo's side strip). A dot while the agent's newest page waits (#1413).
struct PreviewButton: View {
    let count: Int
    let unseen: Bool
    var open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(spacing: 5) {
                Image(systemName: "macwindow").font(.caption.weight(.semibold))
                Text(count == 1 ? tr("Local browser") : tr("Local browser ({n})", ["n": count])).font(.caption.weight(.semibold)).lineLimit(1)
            }
            .foregroundStyle(unseen ? Palette.info : Palette.inkMuted)
            .padding(.horizontal, 10).frame(height: 26)
            .background(unseen ? Palette.infoSoft : Palette.surfaceHover, in: Capsule())
            .overlay(alignment: .topTrailing) {
                if unseen {
                    Circle().fill(Palette.info).frame(width: 8, height: 8)
                        .overlay(Circle().strokeBorder(Palette.bg, lineWidth: 1.5))
                        .offset(x: 2, y: -2)
                        .accessibilityHidden(true)
                }
            }
            .fixedSize()
        }
        .buttonStyle(.plain)
        .keyboardShortcut("v", modifiers: [.command, .shift])
        .accessibilityLabel(count == 1 ? tr("Local browser") : tr("Local browser ({n})", ["n": count]))
        .accessibilityValue(unseen ? tr("New in the local browser") : "")
    }
}

/// One row of the list: icon, name, where it is, how long ago.
struct PreviewRow: View {
    let preview: TaskPreview
    let api: API?

    var body: some View {
        let now = Date().timeIntervalSince1970 * 1000
        HStack(spacing: 12) {
            Image(systemName: icon).font(.body).foregroundStyle(Palette.inkMuted).frame(width: 24)
            VStack(alignment: .leading, spacing: 2) {
                Text(PreviewLink.name(url: preview.url, label: preview.label)).font(.body).foregroundStyle(Palette.ink).lineLimit(2)
                Text(PreviewLink.detailShown(preview.url)).font(.caption).foregroundStyle(Palette.inkFaint).lineLimit(1).truncationMode(.middle)
            }
            Spacer(minLength: 8)
            Text(PreviewLink.agoShown(preview.at, now: now)).font(.caption).foregroundStyle(Palette.inkFaint).monospacedDigit()
        }
        .padding(.vertical, 2)
        .contentShape(Rectangle())
    }

    private var icon: String {
        if case .note = PreviewLink.resolve(preview.url, paired: api != nil, net: NetCtx.current) { return "laptopcomputer" }
        return (preview.url.hasPrefix("/local-browser/") || preview.url.hasPrefix("/preview/")) ? "doc.richtext" : "globe"
    }
}

/// The pane's head (beside the chat): back to the list, the title, extra buttons, Close.
struct PreviewHead<Extra: View>: View {
    let title: String
    var back: (() -> Void)?
    var close: () -> Void
    @ViewBuilder var extra: () -> Extra

    var body: some View {
        HStack(spacing: 14) {
            if let back {
                Button(action: back) { Label(tr("Local browser"), systemImage: "chevron.backward").labelStyle(.iconOnly) }
                    .keyboardShortcut("[", modifiers: .command)
            }
            Text(title).font(.headline).foregroundStyle(Palette.ink).lineLimit(1).truncationMode(.tail)
            Spacer(minLength: 8)
            extra()
            Button(action: close) { Label(tr("Close"), systemImage: "xmark").labelStyle(.iconOnly) }
                .keyboardShortcut(.cancelAction)
        }
        .font(.body.weight(.medium))
        .tint(Palette.ink)
        .padding(.horizontal, 16)
        .frame(height: 48)
    }
}

/// One page: the web view with Back, Forward, Reload, the start page, Share and Close; or the note why it cannot load.
/// `inline`: in the pane beside the chat, with its own head and button row instead of the navigation bar's.
struct PreviewPage: View {
    let preview: TaskPreview
    let api: API?
    var close: () -> Void
    var taskId: String? = nil
    var inline = false
    /// Inline with several pages: back to their list.
    var back: (() -> Void)? = nil
    @StateObject private var web = PreviewWeb()
    /// Taskdesk network, a page on another port of the server: its share, once made (or why it could not be).
    @State private var portShare: URL?
    @State private var portError: String?
    @State private var address = ""
    @State private var editingAddress = false
    @State private var marking: BrowserMark?
    @State private var draft: BrowserDraft?
    @State private var captureError = false

    private var link: PreviewLink { PreviewLink.resolve(preview.url, paired: api != nil, net: NetCtx.current) }
    private var start: URL? {
        if case .web(let u) = link { return u }
        if case .port = link { return portShare }
        return nil
    }
    private var title: String {
        let t = web.title.trimmingCharacters(in: .whitespacesAndNewlines)
        return t.isEmpty ? PreviewLink.name(url: preview.url, label: preview.label) : t
    }

    var body: some View {
        VStack(spacing: 0) {
            if inline {
                PreviewHead(title: title, back: back, close: close) { shareMenu }
                Divider()
            }
            content
            if inline, start != nil {
                Divider()
                HStack { navButtons }.padding(.horizontal, 24).frame(height: 46).tint(Palette.ink)
            }
        }
        .navigationTitle(inline ? "" : title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if !inline {
                ToolbarItem(placement: .cancellationAction) {
                    Button { close() } label: { Label(tr("Close"), systemImage: "xmark") }.keyboardShortcut(.cancelAction)
                }
                ToolbarItem(placement: .primaryAction) { shareMenu }
                if start != nil { ToolbarItemGroup(placement: .bottomBar) { navButtons } }
            }
        }
        .alert(tr("Address"), isPresented: $editingAddress) {
            TextField(tr("Search Google or type an address"), text: $address)
                .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
            Button(tr("Go")) { if let destination { web.open(destination) } }.disabled(destination == nil)
            Button(tr("Cancel"), role: .cancel) {}
        }
        .alert(tr("Nothing to pick there."), isPresented: $captureError) { Button(tr("OK")) {} }
        .sheet(item: $draft) { item in
            if let api, let taskId { BrowserComment(draft: item, api: api, taskId: taskId) }
        }
    }

    private var destination: URL? {
        guard let s = PreviewAddress.parse(address),
              case .web(let u) = PreviewLink.resolve(s, paired: api != nil, net: NetCtx.current) else { return nil }
        return u
    }

    private var shownAddress: String {
        guard let url = web.url, url.scheme != PreviewScheme.scheme, url.scheme != ShareScheme.scheme else { return appLink(web.url) }
        return url.absoluteString
    }

    @ViewBuilder private var content: some View {
        switch link {
        case .web(let u):
            webContent(u)
        case let .port(port, path):
            if let u = portShare {
                webContent(u)
            } else if let e = portError {
                ContentUnavailableView {
                    Label(tr("The page did not load"), systemImage: "exclamationmark.triangle")
                } description: {
                    Text(e)
                } actions: {
                    Button(tr("Try again")) { portError = nil } // the progress view's task asks again
                    if taskId != nil, api?.pairing.isDemo == false {
                        Button(tr("Ask the agent to start it")) {
                            draft = BrowserDraft(url: preview.url, prompt: tr("Please start or fix this preview and open it again.") + " " + preview.url)
                        }
                    }
                }
                .frame(maxHeight: .infinity)
            } else {
                Skeleton(height: 240, radius: 12).padding(16).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                    .task { await sharePort(port, path) }
            }
        case .note(let why):
            ContentUnavailableView {
                Label(PreviewLink.name(url: preview.url, label: preview.label), systemImage: "laptopcomputer")
            } description: {
                Text(PreviewLink.noteShown(why))
            } actions: {
                Button { UIPasteboard.general.string = preview.url } label: { Label(tr("Copy link"), systemImage: "doc.on.doc") }
            }
            .frame(maxHeight: .infinity)
        }
    }

    private func webContent(_ u: URL) -> some View {
        PreviewWebView(web: web, api: api)
            .overlay { if let e = web.failed { failure(e) } }
            .overlay(alignment: .top) {
                if web.loading { PartProgress(value: web.progress * 100, size: .xs) }
            }
            .overlay {
                BrowserMarkOverlay(mode: $marking) { mode, start, end in
                    Task {
                        do { draft = try await web.capture(mode, from: start, to: end, url: shownAddress) }
                        catch { captureError = true }
                    }
                }
            }
            .onAppear { web.attach(api); web.open(u) }
    }

    /// Taskdesk network: shares the server's port for this phone, then opens the share at `path`.
    private func sharePort(_ port: Int, _ path: String) async {
        guard let api else { portError = PreviewLink.noteShown(PreviewLink.unknown); return }
        do {
            let id = try await api.shareMeshPort(port)
            guard let u = ShareScheme.url(id: id, path: path) else { throw URLError(.badServerResponse) }
            portShare = u
        } catch {
            portError = error.localizedDescription
        }
    }

    /// The link to copy for a page no browser can open: a share's own link (`taskdesk://netshare/<id>`, opens in the
    /// apps), else the link the agent gave.
    private func appLink(_ u: URL?) -> String {
        if let u, u.scheme == ShareScheme.scheme, let id = u.host, NetLinks.isShareId(id) { return NetLinks.shareLink(id) }
        return preview.url
    }

    /// Share, open in the browser, copy: for pages with a web address (a task's files have none outside the app). A
    /// shared page, or a page of the server on the Taskdesk network, opens in no browser: only Copy link.
    @ViewBuilder private var shareMenu: some View {
        Menu {
            if start != nil, api?.pairing.isDemo != true {
                Button(tr("Search Google or type an address"), systemImage: "magnifyingglass") {
                    address = shownAddress
                    editingAddress = true
                }
            }
            if taskId != nil, api?.pairing.isDemo == false {
                if start != nil, web.failed == nil {
                    Button(tr("Pick an element"), systemImage: "scope") { marking = .element }
                    Button(tr("Screenshot of an area"), systemImage: "crop") { marking = .area }
                }
                Button(tr("Ask the agent to start it"), systemImage: "play") {
                    draft = BrowserDraft(url: preview.url, prompt: tr("Please start or fix this preview and open it again.") + " " + preview.url)
                }
                Divider()
            }
            if let u = web.url ?? start, u.scheme != PreviewScheme.scheme, u.scheme != ShareScheme.scheme,
               NetLinks.route(u.absoluteString, NetCtx.current) == .web {
                ShareLink(item: u) { Label(tr("Share"), systemImage: "square.and.arrow.up") }
                Button { UIApplication.shared.open(u) } label: { Label(tr("Open in browser"), systemImage: "safari") }
                Button { UIPasteboard.general.url = u } label: { Label(tr("Copy link"), systemImage: "doc.on.doc") }
            } else {
                Button { UIPasteboard.general.string = appLink(web.url ?? start) } label: { Label(tr("Copy link"), systemImage: "doc.on.doc") }
            }
        } label: { Label(tr("More"), systemImage: "ellipsis.circle") }
    }

    @ViewBuilder private var navButtons: some View {
        Button { web.view.goBack() } label: { Label(tr("Back"), systemImage: "chevron.backward") }
            .disabled(!web.canGoBack).keyboardShortcut("[", modifiers: [.command, .option])
        Spacer()
        Button { web.view.goForward() } label: { Label(tr("Forward"), systemImage: "chevron.forward") }
            .disabled(!web.canGoForward).keyboardShortcut("]", modifiers: [.command, .option])
        Spacer()
        Button { if web.loading { web.view.stopLoading() } else { web.reload() } } label: {
            Label(web.loading ? tr("Stop") : tr("Reload"), systemImage: web.loading ? "xmark" : "arrow.clockwise")
        }
        .keyboardShortcut("r", modifiers: .command)
        Spacer()
        // The page the agent opened, after the person navigated away from it.
        Button { if let start { web.open(start) } } label: { Label(tr("Start page"), systemImage: "house") }
            .disabled(!web.awayFrom(start))
            .keyboardShortcut("h", modifiers: [.command, .shift])
    }

    private func failure(_ e: String) -> some View {
        ContentUnavailableView {
            Label(tr("The page did not load"), systemImage: "exclamationmark.triangle")
        } description: {
            Text(e)
        } actions: {
            Button(tr("Try again")) { web.reload() }
            if taskId != nil, api?.pairing.isDemo == false {
                Button(tr("Ask the agent to start it")) {
                    draft = BrowserDraft(url: preview.url, prompt: tr("Please start or fix this preview and open it again.") + " " + preview.url)
                }
            }
        }
        .background(Palette.bg)
    }
}

/// The web view and what the toolbar shows of it (title, address, back/forward, loading).
@MainActor final class PreviewWeb: NSObject, ObservableObject, WKNavigationDelegate, WKUIDelegate {
    let view: WKWebView
    /// Loads `taskdesk-preview://` (a task's files) through the app's connection.
    private let files = PreviewScheme()
    /// Loads `taskdesk-share://<id>/…` (a shared page) through the app's connection.
    private let shares = ShareScheme()
    @Published var title = ""
    @Published var url: URL?
    @Published var canGoBack = false
    @Published var canGoForward = false
    @Published var loading = false
    @Published var progress = 0.0
    @Published var failed: String?
    private var watches: [NSKeyValueObservation] = []
    private var opened: URL?
    /// A page's <video> or <audio> with sound holds the app's audio session while it plays, so it is heard also with
    /// the silent switch on (the web view plays through the app's session; MediaAudio, #1271).
    private let sound: VideoSound
    /// Which frames of the page play with sound, as their scripts tell it.
    private let media: MediaMessages

    override init() {
        let c = WKWebViewConfiguration()
        c.allowsInlineMediaPlayback = true
        let media = MediaMessages()
        self.media = media
        // In a world of its own: the page cannot see or fake the handler; the DOM and its events are shared.
        c.userContentController.addUserScript(WKUserScript(source: PreviewWeb.mediaScript, injectionTime: .atDocumentStart,
                                                           forMainFrameOnly: false, in: .defaultClient))
        c.userContentController.add(media, contentWorld: .defaultClient, name: "taskdeskMedia")
        c.websiteDataStore = .nonPersistent() // nothing of a page stays on the phone
        c.setURLSchemeHandler(files, forURLScheme: PreviewScheme.scheme)
        c.setURLSchemeHandler(shares, forURLScheme: ShareScheme.scheme)
        view = WKWebView(frame: .zero, configuration: c)
        sound = VideoSound()
        view.allowsBackForwardNavigationGestures = true
        #if DEBUG
        view.isInspectable = true
        #endif
        super.init()
        media.onChange = { [weak self] playing in self?.sound.set(playing) }
        view.navigationDelegate = self
        view.uiDelegate = self
        watches = [
            view.observe(\.title) { [weak self] v, _ in MainActor.assumeIsolated { self?.title = v.title ?? "" } },
            view.observe(\.url) { [weak self] v, _ in MainActor.assumeIsolated { self?.url = v.url } },
            view.observe(\.canGoBack) { [weak self] v, _ in MainActor.assumeIsolated { self?.canGoBack = v.canGoBack } },
            view.observe(\.canGoForward) { [weak self] v, _ in MainActor.assumeIsolated { self?.canGoForward = v.canGoForward } },
            view.observe(\.isLoading) { [weak self] v, _ in MainActor.assumeIsolated { self?.loading = v.isLoading } },
            view.observe(\.estimatedProgress) { [weak self] v, _ in MainActor.assumeIsolated { self?.progress = v.estimatedProgress } },
        ]
    }

    /// The connection the task's files come through.
    func attach(_ api: API?) { files.api = api; shares.api = api }

    /// Opens `u` once (the view appears again after a push back), or again when asked (the start page button).
    func open(_ u: URL) {
        if opened != nil, u == opened, view.url != nil, !awayFrom(u) { return }
        opened = u
        failed = nil
        view.load(URLRequest(url: u))
    }

    func reload() {
        failed = nil
        if view.url == nil, let opened { view.load(URLRequest(url: opened)) } else { view.reload() }
    }

    /// The person left the page the agent opened (another page, not only another #anchor).
    func awayFrom(_ start: URL?) -> Bool {
        guard let start, let now = url else { return false }
        func plain(_ u: URL) -> String {
            var c = URLComponents(url: u, resolvingAgainstBaseURL: true)
            c?.fragment = nil
            return c?.string ?? u.absoluteString
        }
        return plain(now) != plain(start)
    }

    func webView(_ w: WKWebView, didFail n: WKNavigation!, withError e: Error) { fail(e) }
    func webView(_ w: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) { fail(e) }
    func webView(_ w: WKWebView, didCommit n: WKNavigation!) { failed = nil; silence() } // a new page plays nothing yet
    func webViewWebContentProcessDidTerminate(_ w: WKWebView) { silence() }

    private func silence() {
        media.reset()
        sound.set(false)
    }

    /// Tells the app whether any <video>/<audio> of a frame plays with sound: play, pause, end, mute and volume changes
    /// (media events do not bubble, so on the document in the capture phase). Every frame runs it and tells only its
    /// own state, with an id of its own (`PlayingFrames`). Each element seen also gets listeners of its own: one taken
    /// out of the page pauses, but that pause no longer passes the document.
    static let mediaScript = """
    (() => {
      const frame = Math.random().toString(36).slice(2, 12);
      const kinds = ['play', 'playing', 'pause', 'ended', 'volumechange', 'emptied'];
      const seen = new Set();
      let last = false;
      const tell = () => {
        let now = false;
        for (const m of seen) if (m.isConnected && !m.paused && !m.ended && !m.muted && m.volume > 0) now = true;
        if (now !== last) { last = now; window.webkit.messageHandlers.taskdeskMedia.postMessage({ frame, playing: now }); }
      };
      const on = (e) => {
        const m = e.target;
        if (!(m instanceof HTMLMediaElement)) return;
        if (!seen.has(m)) { seen.add(m); for (const t of kinds) m.addEventListener(t, on); }
        tell();
      };
      for (const t of kinds) document.addEventListener(t, on, true);
      window.addEventListener('pagehide', () => { seen.clear(); tell(); });
    })();
    """

    private func fail(_ e: Error) {
        let ns = e as NSError
        // A stopped load or a page that replaced itself is no failure.
        if ns.domain == NSURLErrorDomain && ns.code == NSURLErrorCancelled { return }
        if ns.domain == "WebKitErrorDomain" && ns.code == 102 { return } // frame load interrupted (a download)
        failed = e.localizedDescription
    }

    /// target=_blank and window.open: in this same view (a sandboxed page may open popups).
    func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures f: WKWindowFeatures) -> WKWebView? {
        if a.targetFrame == nil, let u = a.request.url { w.load(URLRequest(url: u)) }
        return nil
    }
}

/// The page's media messages, without the web view's controller keeping PreviewWeb alive (it holds its handlers).
private final class MediaMessages: NSObject, WKScriptMessageHandler {
    var onChange: ((Bool) -> Void)?
    private var frames = PlayingFrames()

    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
        let body = m.body
        MainActor.assumeIsolated {
            guard frames.take(body) else { return }
            onChange?(frames.any)
        }
    }

    /// A new page or a crashed web process: no frame plays any more.
    func reset() { frames.reset() }
}

/// Which frames of the preview's page play a <video>/<audio> with sound. Each frame's script tells only its own state,
/// so the page plays while any frame does: a frame that stops does not end the sound of another that still plays.
/// Tested in PreviewMediaTests.
struct PlayingFrames {
    private(set) var frames: Set<String> = []
    var any: Bool { !frames.isEmpty }

    /// A frame's message, `{frame: <id>, playing: <bool>}`. false for a message of another shape (nothing changes).
    mutating func take(_ body: Any) -> Bool {
        guard let b = body as? [String: Any], let f = b["frame"] as? String, !f.isEmpty, f.count <= 16,
              let on = b["playing"] as? Bool else { return false }
        if on { frames.insert(f) } else { frames.remove(f) }
        return true
    }

    mutating func reset() { frames = [] }
}

private struct PreviewWebView: UIViewRepresentable {
    @ObservedObject var web: PreviewWeb
    let api: API?
    func makeUIView(context: Context) -> WKWebView { web.attach(api); return web.view }
    func updateUIView(_ v: WKWebView, context: Context) {}
}

// MARK: - A task's files through the app's connection

/// `taskdesk-preview://task/preview/<token>/…`: each request of the web view (the page, its pictures, scripts, styles,
/// relative links) goes to the server's `/preview/…` through `API.previewFile`: the bearer token, and on the Taskdesk
/// network the node's proxy and secret, which a web view cannot add itself. The server's answer goes back with its
/// headers (the sandbox CSP, the type), so the page runs as on the web: without an origin of its own, no storage,
/// no requests out but to its own files.
@MainActor final class PreviewScheme: NSObject, WKURLSchemeHandler {
    static let scheme = "taskdesk-preview"
    static let host = "task"
    var api: API?
    private var running: [ObjectIdentifier: Task<Void, Never>] = [:]

    /// The web view's address for a `/local-browser/…` (or legacy `/preview/…`) path.
    nonisolated static func url(_ path: String) -> URL? {
        guard path.hasPrefix("/local-browser/") || path.hasPrefix("/preview/") else { return nil }
        return URL(string: "\(scheme)://\(host)\(path)")
    }

    /// The server's path (with the query) for a web view address; nil for anything but `/local-browser/…` or `/preview/…` of this scheme.
    nonisolated static func serverPath(_ u: URL) -> String? {
        guard u.scheme == scheme, u.host == host, let c = URLComponents(url: u, resolvingAgainstBaseURL: false),
              (c.percentEncodedPath.hasPrefix("/local-browser/") || c.percentEncodedPath.hasPrefix("/preview/")), !c.percentEncodedPath.contains("/../") else { return nil }
        return c.percentEncodedPath + (c.percentEncodedQuery.map { "?" + $0 } ?? "")
    }

    /// A web view cannot be handed a redirect by a scheme handler: a page that goes on at once instead (the server
    /// redirects a folder's address to the one with a slash, so its relative links work).
    nonisolated static func redirectPage(to location: String, from: URL) -> Data? {
        guard let next = URL(string: location, relativeTo: from)?.absoluteURL, next.scheme == scheme else { return nil }
        let to = next.absoluteString.replacingOccurrences(of: "\"", with: "%22")
        return Data("<!doctype html><meta http-equiv=\"refresh\" content=\"0;url=\(to)\">".utf8)
    }

    /// The headers that go to the server: what says which part and kind of file the page wants.
    nonisolated static func forwarded(_ r: URLRequest) -> [String: String] {
        var h: [String: String] = [:]
        for k in ["Range", "Accept", "If-None-Match", "If-Modified-Since"] { if let v = r.value(forHTTPHeaderField: k) { h[k] = v } }
        // The page itself or one of its fetches (server/preview.ts renders Markdown and text only as a page).
        h["Sec-Fetch-Dest"] = r.url == r.mainDocumentURL ? "document" : "empty"
        return h
    }

    func webView(_ w: WKWebView, start t: WKURLSchemeTask) {
        let id = ObjectIdentifier(t)
        guard let url = t.request.url, let path = Self.serverPath(url), let api else {
            t.didFailWithError(URLError(.unsupportedURL))
            return
        }
        let headers = Self.forwarded(t.request)
        running[id] = Task { @MainActor [weak self] in
            defer { self?.running[id] = nil }
            do {
                var (data, resp) = try await api.localBrowserFile(path, headers: headers)
                guard !Task.isCancelled else { return }
                var fields: [String: String] = [:]
                for (k, v) in resp.allHeaderFields { if let k = k as? String, let v = v as? String { fields[k.lowercased()] = v } }
                var code = resp.statusCode
                if (300 ..< 400).contains(code), let loc = fields["location"], let page = Self.redirectPage(to: loc, from: url) {
                    data = page
                    code = 200
                    fields = ["content-type": "text/html; charset=utf-8", "cache-control": "no-store"]
                }
                // URLSession has already unpacked a compressed body.
                fields["content-encoding"] = nil
                fields["transfer-encoding"] = nil
                fields["content-length"] = String(data.count)
                guard let out = HTTPURLResponse(url: url, statusCode: code, httpVersion: "HTTP/1.1", headerFields: fields) else {
                    throw URLError(.badServerResponse)
                }
                t.didReceive(out)
                t.didReceive(data)
                t.didFinish()
            } catch {
                guard !Task.isCancelled else { return }
                t.didFailWithError(error)
            }
        }
    }

    func webView(_ w: WKWebView, stop t: WKURLSchemeTask) {
        running.removeValue(forKey: ObjectIdentifier(t))?.cancel()
    }
}

// MARK: - A shared page through the app's connection

/// `taskdesk-share://<id>/…`: a share link's page (server/meshshare.ts) in the preview. Each request of the web view
/// (the page, its scripts, pictures, fetches and form posts) goes to the server's `/s/<id>/…` through
/// `API.shareFile`: the bearer token, and on the Taskdesk network the node's proxy and secret. The server hands it to
/// the shared page at its root, so the page's own root-relative links and redirects (`Location: /login`) stay inside
/// the share here. Every share has an origin of its own (the id is the host), so one share's storage and cookies are
/// never another's, and none reaches the app's API: only `/s/<that id>/…` is ever asked for, never a path with `.` or
/// `..` segments (also percent-encoded). Cookies the page sets are kept here per share, in memory, as long as the
/// web view lives (the phone's own cookie store stays out of it).
@MainActor final class ShareScheme: NSObject, WKURLSchemeHandler {
    static let scheme = "taskdesk-share"
    var api: API?
    private var running: [ObjectIdentifier: Task<Void, Never>] = [:]
    private var jars: [String: [HTTPCookie]] = [:]

    /// The web view's address of a share's page (`path` with its query and fragment, as NetLinks gives it).
    nonisolated static func url(id: String, path: String) -> URL? {
        guard NetLinks.isShareId(id) else { return nil }
        let p = path.hasPrefix("/") ? path : "/" + path
        let allowed = CharacterSet.urlQueryAllowed.union(CharacterSet(charactersIn: "%#"))
        return URL(string: "\(scheme)://\(id)\(p.addingPercentEncoding(withAllowedCharacters: allowed) ?? p)")
    }

    /// The server's path (with the query) for a web view address: `/s/<id>/…`; nil for anything else, and for a path
    /// with a `.` or `..` segment (raw or percent-encoded) or an encoded slash.
    nonisolated static func serverPath(_ u: URL) -> String? {
        guard u.scheme == scheme, let id = u.host, NetLinks.isShareId(id),
              let c = URLComponents(url: u, resolvingAgainstBaseURL: false) else { return nil }
        let path = c.percentEncodedPath.isEmpty ? "/" : c.percentEncodedPath
        guard path.hasPrefix("/") else { return nil }
        for seg in path.split(separator: "/", omittingEmptySubsequences: false) {
            guard let d = String(seg).removingPercentEncoding else { return nil }
            if d == "." || d == ".." || d.contains("/") || d.contains("\\") { return nil }
        }
        return "/s/\(id)\(path)" + (c.percentEncodedQuery.map { "?" + $0 } ?? "")
    }

    /// Where a redirect of the shared page goes in the web view: a root-relative or relative `Location` inside the same
    /// share; an absolute one to the server's own loopback (a dev server's `http://localhost:5173/login`) too. nil:
    /// anywhere else (the web view gets the answer as it is).
    nonisolated static func redirectTarget(_ location: String, from: URL) -> URL? {
        guard let id = from.host, let next = URL(string: location, relativeTo: from)?.absoluteURL else { return nil }
        if next.scheme == scheme { return next.host == id ? next : nil }
        guard let s = next.scheme?.lowercased(), s == "http" || s == "https", let h = next.host, PreviewLink.isLocal(h.lowercased()),
              let c = URLComponents(url: next, resolvingAgainstBaseURL: false) else { return nil }
        let page = (c.percentEncodedPath.isEmpty ? "/" : c.percentEncodedPath) + (c.percentEncodedQuery.map { "?" + $0 } ?? "")
            + (c.percentEncodedFragment.map { "#" + $0 } ?? "")
        return URL(string: "\(scheme)://\(id)\(page)")
    }

    /// The headers that go to the server: the page's own, without what the app sets itself (the token, the node's
    /// secret, cookies) or what names this scheme (Origin, Referer).
    nonisolated static func forwarded(_ r: URLRequest) -> [String: String] {
        let drop: Set<String> = ["authorization", "cookie", "host", "connection", "content-length", "origin", "referer",
                                 MeshNet.header.lowercased(), "accept-encoding"]
        var h: [String: String] = [:]
        for (k, v) in r.allHTTPHeaderFields ?? [:] where !drop.contains(k.lowercased()) { h[k] = v }
        return h
    }

    /// A request's body: WebKit hands a form post's or a fetch's body over as data or as a stream.
    nonisolated static func body(_ r: URLRequest) -> Data? {
        if let b = r.httpBody { return b }
        guard let s = r.httpBodyStream else { return nil }
        s.open()
        defer { s.close() }
        var out = Data()
        var buf = [UInt8](repeating: 0, count: 64 * 1024)
        while true {
            let n = s.read(&buf, maxLength: buf.count)
            if n <= 0 { break }
            out.append(buf, count: n)
        }
        return out
    }

    /// The address the share's cookies are kept for (HTTPCookie needs an http one).
    private static func cookieURL(_ id: String, _ u: URL) -> URL? {
        let path = URLComponents(url: u, resolvingAgainstBaseURL: false)?.percentEncodedPath ?? "/"
        return URL(string: "http://\(id).share.invalid\(path.isEmpty ? "/" : path)")
    }

    private func cookieHeader(_ id: String, _ u: URL) -> String? {
        let now = Date()
        jars[id] = jars[id]?.filter { ($0.expiresDate ?? .distantFuture) > now }
        guard let at = Self.cookieURL(id, u), let jar = jars[id], !jar.isEmpty else { return nil }
        let path = at.path.isEmpty ? "/" : at.path
        let fit = jar.filter { path.hasPrefix($0.path.isEmpty ? "/" : $0.path) }
        return HTTPCookie.requestHeaderFields(with: fit)["Cookie"]
    }

    private func keep(_ setCookie: String?, _ id: String, _ u: URL) {
        guard let setCookie, let at = Self.cookieURL(id, u) else { return }
        let got = HTTPCookie.cookies(withResponseHeaderFields: ["Set-Cookie": setCookie], for: at)
        var jar = jars[id] ?? []
        for c in got {
            jar.removeAll { $0.name == c.name && $0.path == c.path }
            if (c.expiresDate ?? .distantFuture) > Date() { jar.append(c) }
        }
        jars[id] = jar
    }

    func webView(_ w: WKWebView, start t: WKURLSchemeTask) {
        let key = ObjectIdentifier(t)
        guard let url = t.request.url, let id = url.host, let path = Self.serverPath(url), let api else {
            t.didFailWithError(URLError(.unsupportedURL))
            return
        }
        let method = (t.request.httpMethod ?? "GET").uppercased()
        var headers = Self.forwarded(t.request)
        if let c = cookieHeader(id, url) { headers["Cookie"] = c }
        let body = method == "GET" || method == "HEAD" ? nil : Self.body(t.request)
        running[key] = Task { @MainActor [weak self] in
            defer { self?.running[key] = nil }
            do {
                var (data, resp) = try await api.shareFile(path, method: method, body: body, headers: headers)
                guard !Task.isCancelled else { return }
                self?.keep(resp.value(forHTTPHeaderField: "Set-Cookie"), id, url)
                var fields: [String: String] = [:]
                for (k, v) in resp.allHeaderFields { if let k = k as? String, let v = v as? String { fields[k.lowercased()] = v } }
                var code = resp.statusCode
                // A scheme handler cannot hand the web view a redirect: a page that goes on at once instead.
                if (300 ..< 400).contains(code), code != 304, let loc = fields["location"], let next = Self.redirectTarget(loc, from: url) {
                    let to = next.absoluteString.replacingOccurrences(of: "\"", with: "%22")
                    data = Data("<!doctype html><meta http-equiv=\"refresh\" content=\"0;url=\(to)\">".utf8)
                    code = 200
                    fields = ["content-type": "text/html; charset=utf-8", "cache-control": "no-store"]
                }
                // URLSession has already unpacked a compressed body; the cookies are kept above.
                fields["content-encoding"] = nil
                fields["transfer-encoding"] = nil
                fields["set-cookie"] = nil
                fields["content-length"] = String(data.count)
                guard let out = HTTPURLResponse(url: url, statusCode: code, httpVersion: "HTTP/1.1", headerFields: fields) else {
                    throw URLError(.badServerResponse)
                }
                t.didReceive(out)
                t.didReceive(data)
                t.didFinish()
            } catch {
                guard !Task.isCancelled else { return }
                t.didFailWithError(error)
            }
        }
    }

    func webView(_ w: WKWebView, stop t: WKURLSchemeTask) {
        running.removeValue(forKey: ObjectIdentifier(t))?.cancel()
    }
}

// MARK: - Opening a share or a server page from anywhere

/// A link that only the app can open (NetLinks: a share link, a task's files, on the Taskdesk network a page of the
/// server): from a deep link (`taskdesk://netshare/<id>`, TaskdeskApp), a card's or a message's link (LinkOpening,
/// TaskDetailView): the preview full screen over whatever is on screen, or the note for a page only the desktop app
/// or a browser on the server's network opens. Any other link: false, it opens as before.
@MainActor enum NetOpen {
    /// What `raw` is here (NetLinks with this phone's pairing).
    static func kind(_ raw: String) -> NetLink { NetLinks.route(raw, NetCtx.current) }

    @discardableResult
    static func open(_ raw: String) -> Bool {
        let link = kind(raw)
        if link == .web { return false }
        guard let pairing = Pairing.load() else { return false }
        if case .server = link {
            note(PreviewLink.noteShown(PreviewLink.serverPage))
            return true
        }
        var label = ""
        if case .share = link { label = tr("Shared page") }
        present(TaskPreview(url: raw, label: label, at: Date().timeIntervalSince1970 * 1000), api: API(pairing: pairing))
        return true
    }

    private static func present(_ p: TaskPreview, api: API) {
        guard let top = LinkOpening.topController() else { return }
        let host = UIHostingController(rootView: AnyView(EmptyView()))
        host.rootView = AnyView(
            NavigationStack { PreviewPage(preview: p, api: api, close: { [weak host] in host?.dismiss(animated: true) }) }
                .tint(Palette.ink)
                .environment(\.locale, L10n.shared.locale)
        )
        host.modalPresentationStyle = .pageSheet // swipe down closes it too
        top.present(host, animated: true)
    }

    private static func note(_ text: String) {
        guard let top = LinkOpening.topController() else { return }
        let a = UIAlertController(title: nil, message: text, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "OK", style: .cancel))
        top.present(a, animated: true)
    }
}

// MARK: - Elements picked in the local browser

/// The block the desktop app's element picker adds to a message (web/picker.ts pickBlock): hidden from the bubble,
/// shown as a short list instead. The same rule as web/picker.ts splitPicks; both run web/picker.cases.json.
enum PickedBlock {
    static let head = "Elements picked in the local browser (each one's screenshot is the image named):"
    /// The head before the preview was renamed "Local browser": messages sent before still carry it.
    static let oldHead = "Elements picked in the preview (each one's screenshot is the image named):"
    private static let attached = "Attached files (open them with the Read tool):"

    /// One picked element: its image number (0: none), its first line, where it is written, selector and page.
    struct Shown: Equatable, Decodable {
        var n: Int
        var what: String
        var source: String
        var selector: String
        var url: String
    }

    /// A message's text without its block, and the elements in it.
    static func split(_ text: String) -> (body: String, picks: [Shown]) {
        var found: (at: String.Index, head: String)?
        for h in [head, oldHead] {
            let at: String.Index
            if text.hasPrefix("\(h)\n") { at = text.startIndex }
            else if let r = text.range(of: "\n\(h)\n") { at = text.index(after: r.lowerBound) }
            else { continue }
            if found == nil || at < found!.at { found = (at, h) }
        }
        guard let (at, h) = found else { return (text, []) }
        let rest = String(text[text.index(at, offsetBy: h.count + 1)...])
        let end = rest.range(of: "\n\n\(attached)")
        let block = end.map { String(rest[..<$0.lowerBound]) } ?? rest
        let after = end.map { String(rest[$0.lowerBound...]) } ?? ""
        var picks: [Shown] = []
        for line in block.components(separatedBy: "\n") {
            if let m = line.wholeMatch(of: #/- (?:\[image #(\d+)\]|element): (.*)/#) {
                picks.append(Shown(n: m.1.flatMap { Int($0) } ?? 0, what: String(m.2), source: "", selector: "", url: ""))
                continue
            }
            guard !picks.isEmpty, let kv = line.wholeMatch(of: #/  ([A-Za-z0-9_]+): (.*)/#) else { continue }
            let key = String(kv.1), value = String(kv.2)
            switch key {
            case "selector": picks[picks.count - 1].selector = value
            case "page": picks[picks.count - 1].url = value.components(separatedBy: " · ").last ?? ""
            case "react", "vue", "svelte", "angular":
                picks[picks.count - 1].source = value.firstMatch(of: #/ · (?:written )?at (\S+)/#).map { String($0.1) } ?? ""
            default: break
            }
        }
        var before = String(text[..<at])
        while before.hasSuffix("\n") { before.removeLast() }
        return ((before + after).trimmingCharacters(in: .whitespacesAndNewlines), picks)
    }
}

/// Under the person's text: one row per picked element (its image number, what it is, where it is written), like the
/// web's `PickedList` (web/Chat.tsx).
struct PickedList: View {
    let picks: [PickedBlock.Shown]

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            ForEach(Array(picks.enumerated()), id: \.offset) { _, p in
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Image(systemName: "cursorarrow.rays").font(.caption2).foregroundStyle(Palette.inkFaint)
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(alignment: .firstTextBaseline, spacing: 5) {
                            if p.n > 0 {
                                Text(tr("image #{n}", ["n": p.n])).font(.caption2.weight(.semibold)).foregroundStyle(Palette.inkMuted)
                                    .padding(.horizontal, 5).padding(.vertical, 1)
                                    .background(Palette.surfaceStrong, in: RoundedRectangle(cornerRadius: 4, style: .continuous))
                            }
                            Text(p.what).font(.caption).foregroundStyle(Palette.ink).lineLimit(2).truncationMode(.tail)
                        }
                        if !p.source.isEmpty {
                            Text(p.source).font(.caption2.monospaced()).foregroundStyle(Palette.inkMuted).lineLimit(1).truncationMode(.middle)
                        }
                    }
                }
                .accessibilityElement(children: .combine)
                .contextMenu {
                    if !p.selector.isEmpty { Button { UIPasteboard.general.string = p.selector } label: { Label(tr("Copy selector"), systemImage: "doc.on.doc") } }
                    if !p.source.isEmpty { Button { UIPasteboard.general.string = p.source } label: { Label(tr("Copy source"), systemImage: "chevron.left.forwardslash.chevron.right") } }
                }
            }
        }
        .padding(.horizontal, 10).padding(.vertical, 7)
        .frame(maxWidth: 320, alignment: .leading)
        .background(Palette.surface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Palette.line))
    }
}
