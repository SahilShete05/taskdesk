import SwiftUI
import WebKit
import UniformTypeIdentifiers

/// A typed address is resolved like an agent's preview, never handed directly to WebKit as a custom scheme.
enum PreviewAddress {
    static func parse(_ raw: String) -> String? {
        let s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !s.isEmpty else { return nil }
        if s.hasPrefix("taskdesk://netshare/") || s.hasPrefix("/local-browser/") || s.hasPrefix("/preview/") { return s }
        if s.hasPrefix("/") || s.hasPrefix("~/") { return nil }
        let address: String
        if s.lowercased().hasPrefix("http://") || s.lowercased().hasPrefix("https://") {
            address = s
        } else if s.wholeMatch(of: #/[\w-]+(\.[\w-]+)+(:\d+)?([/?#]\S*)?/#) != nil {
            address = "https://" + s
        } else {
            guard s.firstMatch(of: #/^[a-zA-Z][\w+.-]*:/#) == nil else { return nil }
            var search = URLComponents(string: "https://www.google.com/search")
            search?.queryItems = [URLQueryItem(name: "q", value: s)]
            return search?.string?.replacingOccurrences(of: "+", with: "%2B")
        }
        guard !address.contains(where: { $0.isWhitespace }), let url = URL(string: address),
              url.user == nil, url.password == nil, let host = url.host, !host.isEmpty else { return nil }
        return url.absoluteString
    }
}

struct BrowserPick: Decodable {
    let name: String
    let selector: String
    let component: String?
    let url: String?
    let rect: [String: CGFloat]

    func visible(in bounds: CGRect) -> CGRect? {
        guard let x = rect["x"], let y = rect["y"], let w = rect["w"], let h = rect["h"], w > 0, h > 0 else { return nil }
        let box = CGRect(x: x * bounds.width, y: y * bounds.height, width: w * bounds.width, height: h * bounds.height)
        let visible = box.intersection(bounds)
        return visible.isEmpty ? nil : visible
    }
}

struct BrowserDraft: Identifiable {
    let id = UUID()
    var url: String
    var image: Data?
    var pick: BrowserPick?
    var prompt = ""

    func message(_ note: String, path: String?) -> String {
        func clean(_ s: String) -> String { String(s.components(separatedBy: .newlines).joined(separator: " ").prefix(2048)) }
        var blocks = [note.trimmingCharacters(in: .whitespacesAndNewlines)]
        if let pick {
            let label = path == nil ? "element" : "[image #1]"
            var text = "\(PickedBlock.head)\n- \(label): \(clean(pick.name))\n  selector: \(clean(pick.selector))\n  page: \(clean(url))"
            if let component = pick.component, !component.isEmpty { text += "\n  react: \(clean(component))" }
            blocks.append(text)
        } else if image != nil {
            blocks.append("Screenshot of " + clean(url))
        }
        if let path { blocks.append("\(Attachments.marker)\n- \(path) (image #1)") }
        return blocks.filter { !$0.isEmpty }.joined(separator: "\n\n")
    }
}

struct BrowserComment: View {
    let draft: BrowserDraft
    let api: API
    let taskId: String
    var sent: (String) -> Void = { _ in }
    @Environment(\.dismiss) private var dismiss
    @State private var note = ""
    @State private var busy = false
    @State private var failure: String?
    @State private var path: String?

    var body: some View {
        NavigationStack {
            Form {
                if let data = draft.image, let image = UIImage(data: data) {
                    Image(uiImage: image).resizable().scaledToFit().frame(maxHeight: 220)
                }
                Text(draft.url).font(.caption).lineLimit(4)
                if let pick = draft.pick { Text(pick.selector).font(.caption.monospaced()) }
                TextField(tr("Comment"), text: $note, axis: .vertical).lineLimit(3...10)
                if let failure { Text(failure).foregroundStyle(Palette.danger) }
            }
            .navigationTitle(tr("Send to agent"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(tr("Cancel")) { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(tr("Send")) {
                        busy = true
                        Task {
                            defer { busy = false }
                            do {
                                if path == nil, let image = draft.image { path = try await api.upload(image, name: "screenshot.png").path }
                                try await api.reply(taskId, text: draft.message(note, path: path))
                                sent(note.trimmingCharacters(in: .whitespacesAndNewlines))
                                dismiss()
                            } catch { failure = error.localizedDescription }
                        }
                    }
                    .disabled(draft.image == nil && draft.pick == nil && note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
            .onAppear { note = draft.prompt }
            .disabled(busy)
            .interactiveDismissDisabled(busy)
        }
    }
}

enum BrowserMark { case element, area }

/// Capture the complete gesture above the page so a pick never activates the underlying control.
struct BrowserMarkOverlay: View {
    @Binding var mode: BrowserMark?
    let finish: @MainActor (BrowserMark, CGPoint, CGPoint) -> Void
    @State private var box: CGRect?

    var body: some View {
        if let mode {
            ZStack(alignment: .top) {
                Rectangle().strokeBorder(Palette.info, lineWidth: 3)
                    .contentShape(Rectangle())
                    .gesture(DragGesture(minimumDistance: 0).onChanged { g in
                        box = CGRect(origin: g.startLocation, size: g.translation).standardized
                    }.onEnded { g in
                        box = nil
                        self.mode = nil
                        finish(mode, g.startLocation, g.location)
                    })
                if let box, mode == .area {
                    Rectangle().fill(Palette.info.opacity(0.18)).overlay { Rectangle().stroke(Palette.info) }
                        .frame(width: box.width, height: box.height).position(x: box.midX, y: box.midY)
                        .allowsHitTesting(false)
                }
                Button { box = nil; self.mode = nil } label: {
                    Label(mode == .element ? tr("Pick an element") : tr("Screenshot of an area"), systemImage: "xmark")
                }.buttonStyle(InkButtonStyle(small: true)).padding(6)
            }
        }
    }
}

extension PreviewWeb {
    func capture(_ mode: BrowserMark, from start: CGPoint, to end: CGPoint, url: String) async throws -> BrowserDraft {
        let bounds = view.bounds
        guard !bounds.isEmpty else { throw URLError(.cannotDecodeContentData) }
        let original = view.url
        let config = WKSnapshotConfiguration()
        var picked: BrowserPick?
        if mode == .element {
            guard let scriptURL = Bundle.main.url(forResource: "mobile-pick", withExtension: "js") else { throw URLError(.fileDoesNotExist) }
            let script = try String(contentsOf: scriptURL, encoding: .utf8)
            let result = try await view.evaluateJavaScript(script + "(\(end.x / bounds.width), \(end.y / bounds.height))")
            guard let obj = result as? [String: Any], JSONSerialization.isValidJSONObject(obj) else { throw URLError(.cannotDecodeContentData) }
            let pick = try JSONDecoder().decode(BrowserPick.self, from: JSONSerialization.data(withJSONObject: obj))
            guard let rect = pick.visible(in: bounds) else { throw URLError(.cannotDecodeContentData) }
            picked = pick
            config.rect = rect
        } else {
            let rect = CGRect(x: start.x, y: start.y, width: end.x - start.x, height: end.y - start.y).standardized.intersection(bounds)
            config.rect = rect.width < 3 || rect.height < 3 ? bounds : rect
        }
        guard view.url == original && view.bounds == bounds else { throw URLError(.cancelled) }
        let snapshot = try await view.takeSnapshot(configuration: config)
        guard view.url == original, let data = snapshot.pngData() else { throw URLError(.cannotDecodeContentData) }
        return BrowserDraft(url: url, image: data, pick: picked)
    }
}

/// All four collections come from the already authenticated profile socket.
struct BrowserSuggestion: Decodable { let url: String; let title: String? }
struct BrowserDownload: Decodable, Identifiable {
    let id: String; let task: String?; let name: String; let url: String; let state: String; let path: String?
}
struct BrowserStep: Decodable, Identifiable {
    let id: Int; let task: String; let tool: String; let url: String; let thumb: Data?
}
struct BrowserPin: Decodable, Identifiable {
    let id: Int; let task: String; let url: String; let note: String; let n: Int
}

enum BrowserEvent {
    case suggest(Int, [BrowserSuggestion]), downloads([BrowserDownload]), pins([BrowserPin])
    case steps([BrowserStep]), step(BrowserStep), file(String, Data), capture(BrowserPick?, Data?)

    static func parse(_ obj: [String: Any]) -> Self? {
        func decode<T: Decodable>(_ key: String, _ type: T.Type) -> T? {
            guard let data = obj[key], JSONSerialization.isValidJSONObject(data),
                  let bytes = try? JSONSerialization.data(withJSONObject: data) else { return nil }
            return try? JSONDecoder().decode(type, from: bytes)
        }
        switch obj["t"] as? String {
        case "suggest":
            guard let id = obj["id"] as? Int, let list = decode("list", [BrowserSuggestion].self) else { return nil }
            return .suggest(id, list)
        case "downloads": return decode("list", [BrowserDownload].self).map(Self.downloads)
        case "pins": return decode("list", [BrowserPin].self).map(Self.pins)
        case "steps": return decode("steps", [BrowserStep].self).map(Self.steps)
        case "step": return decode("step", BrowserStep.self).map(Self.step)
        case "file":
            guard let name = obj["name"] as? String, let data = obj["data"] as? String, let bytes = Data(base64Encoded: data) else { return nil }
            return .file((name as NSString).lastPathComponent, bytes)
        case "picked", "shot":
            let image = ((obj["shot"] ?? obj["data"]) as? String).flatMap { Data(base64Encoded: $0) }
            return .capture(decode("info", BrowserPick.self), image)
        default: return nil
        }
    }
}

struct BrowserDocument: FileDocument {
    static var readableContentTypes: [UTType] { [.data] }
    let bytes: Data
    init(_ bytes: Data) { self.bytes = bytes }
    init(configuration: ReadConfiguration) throws { bytes = configuration.file.regularFileContents ?? Data() }
    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper { FileWrapper(regularFileWithContents: bytes) }
}

struct LiveCapture: Equatable {
    let id = UUID()
    let pick: BrowserPick?
    let image: Data?
    static func == (lhs: Self, rhs: Self) -> Bool { lhs.id == rhs.id }
}

struct LiveFile: Equatable {
    let id = UUID()
    let name: String
    let data: Data
    static func == (lhs: Self, rhs: Self) -> Bool { lhs.id == rhs.id }
}

enum LiveToolSheet: String, Identifiable {
    case downloads, steps, pins, handBack
    var id: String { rawValue }
}

func sameBrowserPage(_ a: String, _ b: String) -> Bool {
    a.split(separator: "#", maxSplits: 1, omittingEmptySubsequences: false).first == b.split(separator: "#", maxSplits: 1, omittingEmptySubsequences: false).first
}

struct LiveToolsSheet: View {
    let kind: LiveToolSheet
    @ObservedObject var browser: LiveBrowser
    let taskId: String?
    let onDraft: (BrowserDraft) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var note = ""

    private var currentURL: String { browser.state?.url ?? "" }
    private var myDownloads: [BrowserDownload] {
        Array(browser.downloads.filter { taskId == nil || $0.task == nil || $0.task == taskId }.reversed())
    }
    private var mySteps: [BrowserStep] {
        Array(browser.steps.filter { taskId == nil || $0.task == taskId }.suffix(20).reversed())
    }
    private var myPins: [BrowserPin] {
        browser.pins.filter { $0.task == taskId && sameBrowserPage($0.url, currentURL) }.sorted { $0.n < $1.n }
    }

    var body: some View {
        NavigationStack {
            Group {
                switch kind {
                case .handBack:
                    Form {
                        TextField(tr("Note for the agent"), text: $note, axis: .vertical).lineLimit(3...8)
                    }
                case .downloads:
                    List {
                        if myDownloads.isEmpty {
                            Text(tr("Nothing here yet.")).foregroundStyle(Palette.inkMuted)
                        } else {
                            ForEach(myDownloads) { d in
                                VStack(alignment: .leading, spacing: 6) {
                                    Text(d.name).font(.subheadline.weight(.medium))
                                    if d.state == "done" {
                                        HStack(spacing: 12) {
                                            Button(tr("Save")) {
                                                browser.send(["t": "getdownload", "id": d.id])
                                                dismiss()
                                            }
                                            .buttonStyle(.bordered)
                                            if taskId != nil, let path = d.path {
                                                Button(tr("Send to agent")) {
                                                    onDraft(BrowserDraft(url: d.url, prompt: "The server browser downloaded a file: " + path)) // i18n-ignore: agent prompt
                                                    dismiss()
                                                }
                                                .buttonStyle(InkButtonStyle(small: true))
                                            }
                                        }
                                        .font(.caption)
                                    } else {
                                        Text(d.state == "progress" ? tr("Downloading…") : tr("Canceled"))
                                            .font(.caption).foregroundStyle(Palette.inkMuted)
                                    }
                                }
                                .padding(.vertical, 2)
                            }
                        }
                    }
                case .steps:
                    List {
                        if mySteps.isEmpty {
                            Text(tr("Nothing here yet.")).foregroundStyle(Palette.inkMuted)
                        } else {
                            ForEach(mySteps) { s in
                                VStack(alignment: .leading, spacing: 6) {
                                    if let data = s.thumb, let img = UIImage(data: data) {
                                        Image(uiImage: img).resizable().scaledToFit().frame(maxHeight: 160).clipShape(RoundedRectangle(cornerRadius: 8))
                                    }
                                    Text(s.tool.replacingOccurrences(of: "_", with: " ")).font(.subheadline.weight(.medium))
                                    if !s.url.isEmpty {
                                        Text(s.url).font(.caption).foregroundStyle(Palette.inkMuted).lineLimit(2)
                                    }
                                }
                                .padding(.vertical, 2)
                            }
                        }
                    }
                case .pins:
                    List {
                        if myPins.isEmpty {
                            Text(tr("Nothing here yet.")).foregroundStyle(Palette.inkMuted)
                        } else {
                            ForEach(myPins) { p in
                                HStack(spacing: 8) {
                                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                                        Count(p.n, size: .step).firstLineCentered(.subheadline)
                                        Text(p.note).font(.subheadline).frame(maxWidth: .infinity, alignment: .leading)
                                    }
                                    Button(tr("Fixed")) { browser.send(["t": "unpin", "id": p.id]) }
                                        .buttonStyle(.bordered).font(.caption)
                                }
                            }
                            if let taskId, !currentURL.isEmpty {
                                Button(tr("All fixed")) {
                                    browser.send(["t": "unpin", "task": taskId, "url": currentURL])
                                }
                            }
                        }
                    }
                }
            }
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if kind == .handBack {
                    ToolbarItem(placement: .cancellationAction) { Button(tr("Cancel")) { dismiss() } }
                    ToolbarItem(placement: .confirmationAction) {
                        Button(tr("Hand back")) {
                            browser.send(["t": "pause", "on": false, "note": note.trimmingCharacters(in: .whitespacesAndNewlines)])
                            dismiss()
                        }
                    }
                } else {
                    ToolbarItem(placement: .confirmationAction) { Button(tr("Done")) { dismiss() } }
                }
            }
        }
    }

    private var title: String {
        switch kind {
        case .handBack: return tr("Hand back")
        case .downloads: return tr("Downloads")
        case .steps: return tr("Steps")
        case .pins: return tr("Pins")
        }
    }
}
