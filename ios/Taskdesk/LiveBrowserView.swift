import PhotosUI
import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// The server browser's live view (the same as ⇧B in Taskdesk on the web, web/Browser.tsx): the pictures of my
/// browser on the server, with touch (taps, scrolling, swipes, sliders), pinch zoom, typing, the address bar and tabs.
/// It talks to server/browser.ts through the phone listener: a one-time ticket (POST /api/browser/ticket), then the
/// WebSocket /browser/<profile>?ticket=… with the pairing token. What is typed or pasted goes straight into the page;
/// nothing of it is stored or logged here.

// MARK: - Connection

struct LiveTab: Codable, Equatable, Identifiable { var id: String; var url: String; var title: String }
struct LiveFileChooser: Codable, Equatable { var multiple: Bool; var accept: String }
struct LiveState: Codable, Equatable {
    var running: Bool
    var tabs: [LiveTab]
    var active: String?
    var url: String
    var title: String
    var agent: Bool
    var paused: Bool
    var manualPause: Bool
    /// A file input on the page asked for files (nil: none).
    var fileChooser: LiveFileChooser?
}

extension API {
    /// A one-time ticket for my server browser's live view; `url` opens in a new tab there.
    func browserTicket(url: String?) async throws -> String {
        struct R: Codable { var path: String }
        var body: [String: Any] = ["profile": "default"]
        if let url { body["url"] = url }
        return try JSONDecoder().decode(R.self, from: await send("/api/browser/ticket", method: "POST", body: body, timeout: 30)).path
    }

    /// The live view WebSocket for a ticket path, with the pairing token (the listener checks it like every call).
    func liveSocketRequest(_ path: String) -> URLRequest? {
        guard let base = pairing.baseURL, var c = URLComponents(url: base, resolvingAgainstBaseURL: false) else { return nil }
        c.scheme = c.scheme == "https" ? "wss" : "ws"
        guard let u = URL(string: path, relativeTo: c.url) else { return nil }
        var r = URLRequest(url: u)
        r.setValue("Bearer \(pairing.token)", forHTTPHeaderField: "Authorization")
        if pairing.mesh != nil, let e = MeshNet.current { r.setValue(e.secret, forHTTPHeaderField: MeshNet.header) }
        r.timeoutInterval = 20
        return r
    }
}

@MainActor
final class LiveBrowser: ObservableObject {
    @Published var frame: UIImage?
    /// The page's size in CSS pixels for the current picture (taps are mapped onto it).
    @Published var page = CGSize(width: 1280, height: 800)
    @Published var state: LiveState?
    @Published var status = "Connecting…" // i18n-ignore: shown through tr()
    @Published var error: String?
    /// The page's focused element after a tap: a text field (with the keyboard that fits it) or not. Every report is new.
    @Published var focus: LiveFocus?
    /// What a long-press found under the finger, for the phone's own menu (nil = none open).
    @Published var context: LiveContext?
    /// The picture comes as video (WebRTC, LiveVideo.swift); the JPEG frames are the fallback until it plays.
    @Published var videoOn = false
    @Published var suggestions: [BrowserSuggestion] = []
    @Published var downloads: [BrowserDownload] = []
    @Published var steps: [BrowserStep] = []
    @Published var pins: [BrowserPin] = []
    @Published var downloadedFile: LiveFile?
    @Published var capture: LiveCapture?
    let video = LiveVideoPeer()

    let api: API
    private var suggestRequest = 0
    private var startURL: String?
    private var task: URLSessionWebSocketTask?
    private var session: URLSession?
    private var closed = false
    private var running = false
    private var generation = 0
    /// The last "Fit" sent: the phone's screen area for the page (nil = the server's own size).
    private var fit: CGSize?
    /// How far the picture is zoomed in on the phone (frames are made sharper for it).
    private var zoom: CGFloat = 1

    init(api: API, url: String?) {
        self.api = api
        startURL = url
        video.toServer = { [weak self] m in
            var msg = m
            msg["t"] = "rtc"
            self?.send(msg)
        }
        video.onPlaying = { [weak self] on in
            guard let self, on != self.videoOn else { return }
            self.videoOn = on
            self.send(["t": "rtc-playing", "on": on])
        }
    }

    /// Connects once; a second onAppear (after a sheet) keeps the open connection.
    func start() {
        guard !running else { return }
        running = true
        closed = false
        Task { await connect() }
    }

    func stop() {
        running = false
        closed = true
        generation += 1
        task?.cancel(with: .goingAway, reason: nil)
        task = nil
        session?.invalidateAndCancel()
        session = nil
        video.stop()
        videoOn = false
    }

    /// The in-app demo's browser (DemoLive.swift): sample pages, nothing leaves the phone.
    private var demo: DemoLive?

    private func connect() async {
        if api.pairing.isDemo {
            let d = DemoLive(startURL: startURL, onState: { [weak self] s in self?.apply(.state(s)) },
                             onFrame: { [weak self] img in self?.frame = img; self?.page = DemoLive.size; self?.status = "Connected" }, // i18n-ignore: shown through tr()
                             onFocus: { [weak self] f in self?.focus = f })
            demo = d
            startURL = nil
            d.show()
            return
        }
        generation += 1
        let gen = generation
        status = "Connecting…" // i18n-ignore: shown through tr()
        do {
            let path = try await api.browserTicket(url: startURL)
            guard !closed, gen == generation, let req = api.liveSocketRequest(path) else { return }
            let s = URLSession(configuration: .default)
            let t = s.webSocketTask(with: req)
            t.maximumMessageSize = 32 * 1024 * 1024 // a sharp frame of a big iPad screen is a few MB
            session?.invalidateAndCancel()
            session = s
            task = t
            t.resume()
            receive(t, gen)
            // The first message proves the socket is open; send the fit right away (it waits in the socket until then).
            if let fit { sendFit(fit) } else if desktop { sendFit(nil) }
            sendSize()
            // Video: a fresh peer connection for this socket; the server answers rtc-start with its offer.
            video.restart { [weak self] in
                guard let self, gen == self.generation else { return }
                self.send(["t": "rtc-start"])
            }
        } catch {
            guard !closed, gen == generation else { return }
            self.error = error.localizedDescription
            status = "Not connected" // i18n-ignore: shown through tr()
            retry(after: 4, gen)
        }
    }

    private func retry(after seconds: Double, _ gen: Int) {
        Task {
            try? await Task.sleep(for: .seconds(seconds))
            if !closed, gen == generation { await connect() }
        }
    }

    private func receive(_ t: URLSessionWebSocketTask, _ gen: Int) {
        t.receive { [weak self] result in
            // Decode off the main thread: a frame is a large base64 JPEG.
            switch result {
            case let .success(msg):
                var text: String?
                switch msg {
                case let .string(s): text = s
                case let .data(d): text = String(data: d, encoding: .utf8)
                @unknown default: text = nil
                }
                let parsed = text.flatMap(LiveBrowser.parse)
                Task { @MainActor in
                    guard let self, gen == self.generation else { return }
                    // A ticket alone doesn't open the page. Keep the URL until the socket connects.
                    if self.startURL != nil { self.startURL = nil }
                    if let parsed { self.apply(parsed) }
                    self.receive(t, gen)
                }
            case .failure:
                Task { @MainActor in
                    guard let self, gen == self.generation, !self.closed else { return }
                    // A successful upgrade can drop before the first message. Don't reopen that page.
                    if (t.response as? HTTPURLResponse)?.statusCode == 101 { self.startURL = nil }
                    self.status = "Disconnected, connecting again…" // i18n-ignore: shown through tr()
                    self.retry(after: 2, gen)
                }
            }
        }
    }

    private enum Message { case frame(UIImage, CGSize), state(LiveState), error(String), focus(LiveFocus), context(LiveContext), meta(CGSize), rtc(String), tool(BrowserEvent) }

    nonisolated private static func parse(_ text: String) -> Message? {
        guard let data = text.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any], let kind = obj["t"] as? String else { return nil }
        switch kind {
        case "frame":
            guard let b64 = obj["data"] as? String, let jpeg = Data(base64Encoded: b64), let img = UIImage(data: jpeg) else { return nil }
            let w = (obj["w"] as? Double) ?? Double(img.size.width)
            let h = (obj["h"] as? Double) ?? Double(img.size.height)
            return .frame(img.preparingForDisplay() ?? img, CGSize(width: w, height: h))
        case "state":
            return (try? JSONDecoder().decode(LiveState.self, from: data)).map(Message.state)
        case "error":
            return (obj["text"] as? String).map(Message.error)
        case "context":
            let str = { (k: String) -> String? in (obj[k] as? String).flatMap { $0.isEmpty ? nil : $0 } }
            return .context(LiveContext(handled: obj["handled"] as? Bool ?? true, link: str("link"), linkText: str("linkText"), image: str("image"), editable: obj["editable"] as? Bool ?? false, text: str("text")))
        case "meta":
            // The video plays: only the page's size (taps map onto it).
            guard let w = obj["w"] as? Double, let h = obj["h"] as? Double else { return nil }
            return .meta(CGSize(width: w, height: h))
        case "rtc":
            return .rtc(text)
        case "focus":
            return .focus(LiveFocus(editable: obj["editable"] as? Bool ?? false, kind: obj["kind"] as? String ?? "text", frame: obj["frame"] as? Bool ?? false))
        default:
            return BrowserEvent.parse(obj).map(Message.tool)
        }
    }

    private func apply(_ m: Message) {
        switch m {
        case let .frame(img, size):
            frame = img
            // The server sends the next picture only after this: on a slow link no backlog of old pictures.
            send(["t": "ack"])
            if size.width > 0, size.height > 0 { page = size }
            if status != "Connected" { status = "Connected"; error = nil } // i18n-ignore: shown through tr()
        case let .state(s):
            state = s
            status = "Connected" // i18n-ignore: shown through tr()
            error = nil
        case let .error(text):
            error = text
        case let .meta(size):
            if size.width > 0, size.height > 0 { page = size }
        case let .rtc(json):
            video.signal(json)
        case let .focus(f):
            focus = f
        case let .context(c):
            // The page showed its own menu (or there is nothing to offer): no menu of the phone's.
            context = c.handled || c.isEmpty ? nil : c
        case let .tool(ev):
            switch ev {
            case let .suggest(id, list):
                if id == suggestRequest { suggestions = list }
            case let .downloads(list):
                downloads = list
            case let .pins(list):
                pins = list
            case let .steps(list):
                steps = Array(list.suffix(60))
            case let .step(step):
                steps = Array((steps + [step]).suffix(60))
            case let .file(name, data):
                downloadedFile = LiveFile(name: name, data: data)
            case let .capture(pick, image):
                capture = LiveCapture(pick: pick, image: image)
            }
        }
    }

    func suggest(_ query: String?) {
        suggestions = []
        suggestRequest += 1
        if let query, !query.isEmpty { send(["t": "suggest", "id": suggestRequest, "q": query]) }
    }

    func forget(_ url: String) {
        suggestRequest += 1
        send(["t": "forget", "url": url])
        suggestions.removeAll { $0.url == url }
    }

    func send(_ m: [String: Any]) {
        if let demo { demo.input(m); return }
        guard let task, let data = try? JSONSerialization.data(withJSONObject: m), let s = String(data: data, encoding: .utf8) else { return }
        task.send(.string(s)) { _ in }
    }

    /// The picture's size on this screen, and that this app confirms each frame ({t:"ack"}): the server then keeps at
    /// most two frames on their way and makes them no larger than shown.
    /// `focus`: tell this app when a tap focuses a text field, so the keyboard comes up by itself.
    func sendSize() {
        let screen = Self.screen
        let b = screen?.bounds.size ?? .zero
        send(["t": "size", "ack": true, "focus": true, "w": Int(b.width.rounded()), "h": Int(b.height.rounded()), "dpr": Double(screen?.scale ?? 2), "zoom": Double(zoom)])
    }

    /// The screen the app shows on, from its window scene: on the iPhone Duo `UIScreen.main` is ambiguous (two displays,
    /// Apple deprecates it there) and went stale when the app moved between them.
    private static var screen: UIScreen? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        return (scenes.first { $0.activationState == .foregroundActive } ?? scenes.first)?.screen
    }

    /// The person zoomed the picture: frames as sharp as the zoom needs (the server keeps them at most 1600 px).
    func sendZoom(_ z: CGFloat) {
        guard abs(z - zoom) > 0.01 else { return }
        zoom = z
        sendSize()
    }

    /// The desktop site was asked for (nil fit then means "desktop", sent again after a reconnect).
    private var desktop = false

    /// "Fit": the mobile site laid out for this screen area, sharp at the screen's scale (nil = the desktop site).
    /// `reload`: the person switched, the page loads again as the other site.
    func sendFit(_ size: CGSize?, reload: Bool = false) {
        fit = size
        desktop = size == nil
        if let size {
            send(["t": "viewport", "on": true, "w": Int(size.width.rounded()), "h": Int(size.height.rounded()), "dpr": Double(Self.screen?.scale ?? 2), "mobile": true, "reload": reload])
        } else {
            send(["t": "viewport", "on": false, "reload": reload])
        }
    }

    // Input, in the page's CSS pixels.
    /// A finger as a real touch ("touchStart", "touchMove", "touchEnd", "touchCancel"): the page answers as on a phone.
    func touch(_ type: String, at p: CGPoint? = nil) {
        var m: [String: Any] = ["t": "touch", "type": type]
        if let p { m["points"] = [["x": p.x, "y": p.y]] }
        send(m)
    }
    /// Files for the page's file chooser: sent in pieces (the socket takes at most 1 MB per message), then chosen.
    /// None: the choice was cancelled.
    func sendFiles(_ files: [(name: String, data: Data)]) {
        var ids: [String] = []
        for f in files {
            let id = UUID().uuidString.replacingOccurrences(of: "-", with: "").prefix(16).lowercased()
            var at = 0
            repeat {
                let end = min(at + 512 * 1024, f.data.count)
                send(["t": "upload", "id": id, "name": f.name, "data": f.data.subdata(in: at..<end).base64EncodedString()])
                at = end
            } while at < f.data.count
            ids.append(String(id))
        }
        send(["t": "files", "ids": ids])
    }

    /// A long-press: a right-click on the page; what is under the finger comes back as `context`.
    func contextMenu(at p: CGPoint) { send(["t": "contextmenu", "x": p.x, "y": p.y]) }
    func tap(_ p: CGPoint) {
        touch("touchStart", at: p)
        touch("touchEnd")
    }
    func scroll(at p: CGPoint, dx: CGFloat, dy: CGFloat) { send(["t": "wheel", "x": p.x, "y": p.y, "dx": dx, "dy": dy]) }
    func type(_ text: String) { if !text.isEmpty { send(["t": "text", "text": text]) } }
    func key(_ name: String, shift: Bool = false) { send(["t": "key", "key": name, "shift": shift]) }
}

/// The focused element of the page after a tap. `frame`: inside a frame of another site, so not known.
struct LiveFocus: Equatable {
    var editable: Bool
    var kind: String
    var frame: Bool
    let id = UUID()
}

/// What is under the finger of a long-press (a link, an image, a text field, the word or the selected text).
struct LiveContext: Equatable {
    var handled: Bool
    var link: String?
    var linkText: String?
    var image: String?
    var editable: Bool
    var text: String?
    var isEmpty: Bool { link == nil && image == nil && !editable && text == nil }

    var title: String {
        if let link { return linkText.flatMap { $0.isEmpty ? nil : $0 } ?? link }
        if let image { return URL(string: image)?.lastPathComponent ?? image }
        if let text { return "“\(text.count > 80 ? String(text.prefix(80)) + "…" : text)”" }
        return tr("Text field")
    }
}

// MARK: - The screen

struct LiveBrowserView: View {
    @Environment(\.dismiss) private var dismiss
    @StateObject private var browser: LiveBrowser
    @State private var address = ""
    @FocusState private var addressFocused: Bool
    /// The visible width of the address field: the text field is at least this wide, wider for a long address.
    @State private var addressWidth: CGFloat = 0
    @State private var keyboard = false
    @State private var fitOn = true
    @State private var stageSize: CGSize = .zero
    /// While the keyboard is up: the stage size from before it came up. The page keeps its layout and the picture its
    /// place (the keyboard just covers the lower part); nothing is laid out again for the smaller area.
    @State private var keyboardFrame: CGSize?
    @State private var fitTask: Task<Void, Never>?
    @State private var drag = DragTracker()
    /// Zoom into the picture (pinch, or the menu): 1 = the whole page. `zoomOrigin`: where the zoomed picture's
    /// top-left corner sits in the stage (always kept so the picture covers the stage).
    @State private var zoom: CGFloat = 1
    @State private var zoomOrigin: CGPoint = .zero
    @State private var pinchStart: (zoom: CGFloat, origin: CGPoint)?
    /// The keyboard came up because a text field was tapped (it goes again when a tap leaves the field).
    @State private var autoKeyboard = false
    @State private var keyboardKind = "text"
    /// The page asked for files: which picker is open, and what it found.
    @State private var askFiles = false
    @State private var photosOpen = false
    @State private var filesOpen = false
    @State private var photoItems: [PhotosPickerItem] = []
    @State private var uploading = false
    @State private var toolSheet: LiveToolSheet?
    @State private var marking: BrowserMark?
    @State private var draft: BrowserDraft?
    @State private var pendingDraft: BrowserDraft?
    @State private var suggestTask: Task<Void, Never>?
    @State private var exportFile: (name: String, doc: BrowserDocument)?

    /// The open chat when opened from a task (enables element pick, pins, screenshots, and sending downloads to the agent).
    private let taskId: String?
    /// Set when the browser shows next to the chat (the open iPhone Duo, an iPad): Done closes it there.
    private let onClose: (() -> Void)?
    /// Next to the chat in the split view: no navigation bar of its own (the split view's detail column does not
    /// reliably show one), so Done, the keyboard and the menu sit in the address bar.
    private let inline: Bool

    /// `url`: the page to open in a new tab (an ask card's sign-in page); nil shows what is open.
    init(api: API, url: String?, taskId: String? = nil, onClose: (() -> Void)? = nil, inline: Bool = false) {
        _browser = StateObject(wrappedValue: LiveBrowser(api: api, url: url))
        self.taskId = taskId
        self.onClose = onClose
        self.inline = inline
    }

    private var tabs: [LiveTab] { browser.state?.tabs ?? [] }

    var body: some View {
        NavigationStack { page }
            .onAppear {
                browser.start()
            }
            .onDisappear {
                suggestTask?.cancel()
                browser.stop()
            }
    }

    private func close() { if let onClose { onClose() } else { dismiss() } }

    private func togglePause() {
        if browser.state?.manualPause == true, !browser.api.pairing.isDemo {
            toolSheet = .handBack
        } else {
            let on = browser.state?.manualPause != true
            var m: [String: Any] = ["t": "pause", "on": on]
            if on, let taskId { m["task"] = taskId }
            browser.send(m)
        }
    }

    private func updateSuggestions() {
        suggestTask?.cancel()
        browser.suggest(nil)
        let q = address.trimmingCharacters(in: .whitespacesAndNewlines)
        guard addressFocused, !browser.api.pairing.isDemo, !q.isEmpty else { return }
        suggestTask = Task {
            try? await Task.sleep(for: .milliseconds(120))
            if !Task.isCancelled { browser.suggest(q) }
        }
    }

    private var pageCore: some View {
        VStack(spacing: 0) {
            addressBar
            if addressFocused, !browser.suggestions.isEmpty { suggestionList }
            if tabs.count > 1 { tabStrip }
            if let s = browser.state, s.agent || s.paused { agentBanner(s) }
            stage
            statusBar
        }
        .background(Palette.bg)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { toolbar }
        .toolbar(inline ? .hidden : .automatic, for: .navigationBar)
        .onChange(of: browser.state?.url, initial: true) { _, u in
            if !addressFocused { address = (u == "about:blank" ? "" : u) ?? "" }
        }
        .onChange(of: address) { _, _ in updateSuggestions() }
        .onChange(of: addressFocused) { _, _ in updateSuggestions() }
        .onChange(of: browser.state?.active) { _, _ in resetZoom() }
        .onChange(of: browser.focus) { _, f in focusChanged(f) }
        .onChange(of: keyboard) { _, on in if !on { autoKeyboard = false } }
    }

    // The page's modifiers in parts: one long chain is too much for the Swift type checker.
    private var page: some View {
        toolOverlays(filePickers(pageCore))
            .confirmationDialog(browser.context?.title ?? "", isPresented: Binding(get: { browser.context != nil }, set: { if !$0 { browser.context = nil } }), titleVisibility: .visible, presenting: browser.context) { c in
                contextActions(c)
            }
    }

    private func toolOverlays(_ content: some View) -> some View {
        content
            .onChange(of: browser.capture) { _, cap in
                guard let cap else { return }
                browser.capture = nil
                if cap.pick == nil, cap.image == nil {
                    browser.error = tr("Nothing to pick there.")
                } else {
                    draft = BrowserDraft(url: cap.pick?.url ?? browser.state?.url ?? "", image: cap.image, pick: cap.pick)
                }
            }
            .onChange(of: browser.downloadedFile) { _, f in
                guard let f else { return }
                browser.downloadedFile = nil
                exportFile = (f.name, BrowserDocument(f.data))
            }
            .fileExporter(isPresented: Binding(get: { exportFile != nil }, set: { if !$0 { exportFile = nil } }),
                          document: exportFile?.doc, contentType: .data, defaultFilename: exportFile?.name) { result in
                if case let .failure(err) = result { browser.error = err.localizedDescription }
                exportFile = nil
            }
            .sheet(item: $toolSheet, onDismiss: {
                if let d = pendingDraft { pendingDraft = nil; draft = d }
            }) { which in
                LiveToolsSheet(kind: which, browser: browser, taskId: taskId) { d in pendingDraft = d }
            }
            .sheet(item: $draft) { item in
                if let taskId {
                    BrowserComment(draft: item, api: browser.api, taskId: taskId) { comment in
                        if !comment.isEmpty, let pick = item.pick {
                            browser.send(["t": "pin", "task": taskId, "url": pick.url ?? item.url, "selector": pick.selector, "rect": pick.rect, "note": comment])
                        }
                    }
                }
            }
    }

    private func filePickers(_ content: some View) -> some View {
        content
        .onChange(of: browser.state?.fileChooser) { _, c in
            askFiles = c != nil
            if c == nil { uploading = false }
        }
        .confirmationDialog(browser.state?.fileChooser?.multiple == true ? tr("The page asks for files") : tr("The page asks for a file"), isPresented: $askFiles, titleVisibility: .visible) {
            Button(tr("Photos")) { photosOpen = true }
            Button(tr("Files")) { filesOpen = true }
            Button(tr("Cancel"), role: .cancel) { browser.sendFiles([]) }
        }
        .photosPicker(isPresented: $photosOpen, selection: $photoItems, maxSelectionCount: browser.state?.fileChooser?.multiple == true ? 10 : 1, matching: .any(of: [.images, .videos]))
        .onChange(of: photoItems) { _, items in
            guard !items.isEmpty else { return }
            photoItems = []
            Task { await sendPhotos(items) }
        }
        .onChange(of: photosOpen) { _, open in
            // Closed without a choice: the page gets none.
            if !open { Task { try? await Task.sleep(for: .milliseconds(400)); if photoItems.isEmpty, !uploading, browser.state?.fileChooser != nil, !filesOpen, !askFiles { browser.sendFiles([]) } } }
        }
        .fileImporter(isPresented: $filesOpen, allowedContentTypes: [.item], allowsMultipleSelection: browser.state?.fileChooser?.multiple == true) { result in
            guard case let .success(urls) = result, !urls.isEmpty else { browser.sendFiles([]); return }
            var files: [(name: String, data: Data)] = []
            for u in urls {
                let scoped = u.startAccessingSecurityScopedResource()
                defer { if scoped { u.stopAccessingSecurityScopedResource() } }
                if let d = try? Data(contentsOf: u) { files.append((u.lastPathComponent, d)) }
            }
            upload(files)
        }
    }

    // MARK: Bars

    @ToolbarContentBuilder private var toolbar: some ToolbarContent {
        ToolbarItem(placement: .cancellationAction) { Button(tr("Done"), action: close) }
        ToolbarItem(placement: .principal) { Text(tr("Server browser")).font(.headline) }
        ToolbarItem(placement: .primaryAction) { keyboardButton }
        // The system's own overflow, not a Menu of ours: in a bar without room the buttons join it instead of
        // folding our menu into theirs (one tap to every action).
        ToolbarItemGroup(placement: .secondaryAction) { moreItems }
    }

    private var keyboardButton: some View {
        Button { autoKeyboard = false; keyboard.toggle() } label: {
            Label(keyboard ? tr("Hide the keyboard") : tr("Type into the page"), systemImage: keyboard ? "keyboard.chevron.compact.down" : "keyboard")
        }
    }

    /// The ⋯ in the inline address bar (no navigation bar there).
    private var moreMenu: some View {
        Menu { moreItems } label: { Image(systemName: "ellipsis.circle") }
            .accessibilityLabel(tr("More"))
    }

    /// Every browser action flat in one menu: tabs and zoom inline (a section, a row of three), no submenus.
    @ViewBuilder private var moreItems: some View {
                Group {
                    Button(tr("Back"), systemImage: "chevron.backward") { browser.send(["t": "back"]) }
                    Button(tr("Forward"), systemImage: "chevron.forward") { browser.send(["t": "forward"]) }
                    Button(tr("Reload"), systemImage: "arrow.clockwise") { browser.send(["t": "reload"]) }
                }
                if !browser.api.pairing.isDemo {
                    Divider()
                    Button(tr("Downloads"), systemImage: "arrow.down.circle") { toolSheet = .downloads }
                    Button(tr("Steps"), systemImage: "list.bullet.rectangle") { toolSheet = .steps }
                    if taskId != nil {
                        Button(tr("Pick an element"), systemImage: "scope") { keyboard = false; marking = .element }
                        Button(tr("Screenshot of an area"), systemImage: "crop") { keyboard = false; marking = .area }
                        Button(tr("Pins"), systemImage: "pin") { toolSheet = .pins }
                    }
                }
                Divider()
                Button(tr("New tab"), systemImage: "plus.square.on.square") { browser.send(["t": "newtab"]) }
                if tabs.count > 1 {
                    Section {
                        ForEach(tabs) { t in
                            Button { browser.send(["t": "tab", "id": t.id]) } label: {
                                if t.id == browser.state?.active { Label(tabTitle(t), systemImage: "checkmark") } else { Text(tabTitle(t)) }
                            }
                        }
                    } header: { Text(tr("Tabs")) }
                }
                Divider()
                ControlGroup {
                    Button(tr("Zoom out"), systemImage: "minus.magnifyingglass") { zoomBy(1 / 1.5) }.disabled(zoom <= 1.01)
                    Button(tr("Whole page"), systemImage: "arrow.down.right.and.arrow.up.left") { resetZoom() }.disabled(zoom <= 1.01)
                    Button(tr("Zoom in"), systemImage: "plus.magnifyingglass") { zoomBy(1.5) }.disabled(zoom >= maxZoom - 0.01)
                }
                // Like Safari: the phone gets the mobile site; the desktop site is one tap away (and back).
                Button(fitOn ? tr("Request Desktop Website") : tr("Request Mobile Website"), systemImage: fitOn ? "desktopcomputer" : "iphone") {
                    fitOn.toggle()
                    browser.sendFit(fitOn ? stageSize : nil, reload: true)
                }
                if let s = browser.state {
                    Button(s.manualPause ? tr("Hand back") : tr("Pause agents"), systemImage: s.manualPause ? "play" : "pause") { togglePause() }
                }
    }

    private var addressBar: some View {
        HStack(spacing: 8) {
            if inline {
                Button(tr("Done"), action: close).fontWeight(.semibold)
            }
            Button { browser.send(["t": "back"]) } label: { Image(systemName: "chevron.backward").frame(width: 30, height: 34) }
                .accessibilityLabel(tr("Back"))
            HStack(spacing: 6) {
                Image(systemName: address.hasPrefix("https://") ? "lock.fill" : "globe").font(.system(size: 11)).foregroundStyle(Palette.inkFaint)
                // The field is as wide as its text inside a sideways scroll view: a long address can be swiped left and
                // right to read it whole (a plain text field only moves with the cursor).
                ScrollView(.horizontal, showsIndicators: false) {
                    TextField(tr("Address"), text: $address)
                        .focused($addressFocused)
                        .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled().submitLabel(.go)
                        .font(.subheadline)
                        .fixedSize(horizontal: true, vertical: false)
                        .frame(minWidth: addressWidth, alignment: .leading)
                        .contentShape(Rectangle())
                        .onTapGesture { addressFocused = true }
                        .onSubmit {
                            browser.send(["t": "nav", "url": address])
                            addressFocused = false
                        }
                }
                .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
                .background(GeometryReader { g in Color.clear.onAppear { addressWidth = g.size.width }.onChange(of: g.size.width) { _, w in addressWidth = w } })
            }
            .padding(.horizontal, 10).frame(height: 34)
            .background(Palette.surfaceHover, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            Button { browser.send(["t": "reload"]) } label: { Image(systemName: "arrow.clockwise").frame(width: 30, height: 34) }
                .accessibilityLabel(tr("Reload"))
            if inline {
                keyboardButton.frame(width: 30, height: 34)
                moreMenu.frame(width: 30, height: 34)
            }
        }
        .foregroundStyle(Palette.ink)
        .padding(.horizontal, 10).padding(.vertical, 6)
        .background(Palette.surface)
        .overlay(alignment: .bottom) { Rectangle().fill(Palette.line).frame(height: 0.5) }
    }

    private var suggestionList: some View {
        VStack(spacing: 0) {
            ForEach(Array(browser.suggestions.prefix(4).enumerated()), id: \.offset) { _, entry in
                HStack(spacing: 8) {
                    Button {
                        if let tab = tabs.first(where: { $0.url == entry.url }) {
                            browser.send(["t": "tab", "id": tab.id])
                        } else {
                            browser.send(["t": "nav", "url": entry.url])
                        }
                        addressFocused = false
                    } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(entry.title?.isEmpty == false ? entry.title! : entry.url)
                                .font(.subheadline).foregroundStyle(Palette.ink).lineLimit(1)
                            if let t = entry.title, !t.isEmpty {
                                Text(entry.url).font(.caption2).foregroundStyle(Palette.inkMuted).lineLimit(1)
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .buttonStyle(.plain)
                    Button { browser.forget(entry.url) } label: {
                        Image(systemName: "xmark").font(.caption).foregroundStyle(Palette.inkMuted).frame(width: 28, height: 28)
                    }
                    .accessibilityLabel(tr("Forget"))
                }
                .padding(.horizontal, 12).padding(.vertical, 6)
                Divider()
            }
        }
        .background(Palette.surface)
    }

    private var tabStrip: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                ForEach(tabs) { t in
                    let on = t.id == browser.state?.active
                    HStack(spacing: 4) {
                        Button { browser.send(["t": "tab", "id": t.id]) } label: { Text(tabTitle(t)).lineLimit(1).frame(maxWidth: 150) }
                        Button { browser.send(["t": "closetab", "id": t.id]) } label: { Image(systemName: "xmark").font(.system(size: 9, weight: .bold)) }
                            .accessibilityLabel(tr("Close tab"))
                    }
                    .font(.caption)
                    .padding(.horizontal, 10).frame(height: 28)
                    .background(on ? Palette.surfaceStrong : Palette.surfaceHover, in: Capsule())
                    .foregroundStyle(on ? Palette.ink : Palette.inkMuted)
                }
                Button { browser.send(["t": "newtab"]) } label: { Image(systemName: "plus").font(.caption.weight(.semibold)).frame(width: 28, height: 28) }
                    .background(Palette.surfaceHover, in: Circle()).foregroundStyle(Palette.ink)
                    .accessibilityLabel(tr("New tab"))
            }
            .padding(.horizontal, 10).padding(.vertical, 6)
        }
        .background(Palette.surface)
    }

    private func agentBanner(_ s: LiveState) -> some View {
        HStack(spacing: 10) {
            Image(systemName: s.paused ? "pause.circle" : "sparkles").foregroundStyle(Palette.info)
            Text(s.paused ? tr("Agents are paused.") : tr("An agent is using this tab."))
                .font(.footnote).foregroundStyle(Palette.ink)
            Spacer(minLength: 0)
            Button(s.manualPause ? tr("Hand back") : tr("Pause agents")) { togglePause() }
                .font(.footnote.weight(.semibold)).foregroundStyle(Palette.ink)
        }
        .padding(.horizontal, 14).padding(.vertical, 8)
        .background(Palette.infoSoft)
    }

    // MARK: The picture

    private var stage: some View {
        GeometryReader { geo in
            let layout = keyboardFrame ?? geo.size
            let base = imageRect(in: layout)
            let rect = shownRect(base, in: geo.size)
            ZStack(alignment: .topLeading) {
                Palette.surfaceHover
                // The video lies where the picture is (also zoomed); until it plays it is invisible and the picture shows.
                LiveVideoView(peer: browser.video)
                    .frame(width: max(rect.width, 1), height: max(rect.height, 1))
                    .position(x: rect.midX, y: rect.midY)
                    .opacity(browser.videoOn ? 1 : 0.01)
                    .allowsHitTesting(false)
                if browser.videoOn {
                    EmptyView()
                } else if let img = browser.frame {
                    Image(uiImage: img).resizable().interpolation(.high)
                        .frame(width: rect.width, height: rect.height)
                        .position(x: rect.midX, y: rect.midY)
                } else {
                    VStack(spacing: 10) {
                        if browser.error == nil { Skeleton(width: 160, height: 100, radius: 10) }
                        Text(browser.error ?? tr(browser.status)).font(.footnote).foregroundStyle(browser.error == nil ? Palette.inkMuted : Palette.danger)
                            .shimmer(browser.error == nil)
                            .multilineTextAlignment(.center)
                    }
                    .padding(24).frame(maxWidth: .infinity, maxHeight: .infinity)
                }
                // The keyboard: a hidden key input that sends every key to the page (with Tab, Esc and arrows above it).
                KeyInput(active: $keyboard, kind: keyboardKind, onText: { browser.type($0) }, onKey: { browser.key($0) })
                    .frame(width: 1, height: 1).opacity(0.01)
            }
            .contentShape(Rectangle())
            .gesture(
                DragGesture(minimumDistance: 0, coordinateSpace: .local)
                    .onChanged { g in
                        guard marking == nil else { return }
                        let started = drag.changed(g, rect: rect, browser: browser, blocked: pinchStart != nil, zoomed: zoom > 1.001) { d in pan(d, base: base, in: geo.size) }
                        if let id = started { armLongPress(id, rect: rect) }
                    }
                    .onEnded { g in
                        guard marking == nil else { return }
                        drag.ended(g, rect: rect, browser: browser)
                    }
            )
            .simultaneousGesture(
                MagnifyGesture(minimumScaleDelta: 0.02)
                    .onChanged { g in
                        guard marking == nil else { return }
                        pinch(g, base: base, shown: rect, in: geo.size)
                    }
                    .onEnded { _ in
                        guard marking == nil else { return }
                        pinchEnded()
                    }
            )
            .overlay {
                BrowserMarkOverlay(mode: $marking) { mode, start, end in
                    let page = browser.page
                    let pagePoint = { (p: CGPoint) -> CGPoint in
                        let clamped = CGPoint(x: min(max(p.x, rect.minX), rect.maxX), y: min(max(p.y, rect.minY), rect.maxY))
                        return DragTracker.toPage(clamped, rect: rect, page: page)
                    }
                    let a = pagePoint(start), b = pagePoint(end)
                    if mode == .element {
                        browser.send(["t": "pick", "what": "at", "x": b.x, "y": b.y])
                    } else {
                        let box = CGRect(x: min(a.x, b.x), y: min(a.y, b.y), width: abs(b.x - a.x), height: abs(b.y - a.y))
                        if box.width < 3 || box.height < 3 {
                            browser.send(["t": "shot"])
                        } else {
                            browser.send(["t": "shot", "x": box.minX, "y": box.minY, "w": box.width, "h": box.height])
                        }
                    }
                }
            }
            .overlay(alignment: .topTrailing) {
                if zoom > 1.01 {
                    Button { withAnimation(.easeOut(duration: 0.2)) { resetZoom() } } label: {
                        HStack(spacing: 5) {
                            Text(String(format: "%.1f×", zoom)).monospacedDigit()
                            Image(systemName: "arrow.down.right.and.arrow.up.left").font(.system(size: 10, weight: .semibold))
                        }
                        .font(.caption.weight(.semibold))
                        .padding(.horizontal, 10).frame(height: 28)
                        .foregroundStyle(Palette.onInk)
                        .background(Palette.ink.opacity(0.78), in: Capsule())
                    }
                    .accessibilityLabel(tr("Show the whole page"))
                    .padding(10)
                }
            }
            .onAppear { sizeChanged(geo.size) }
            .onChange(of: geo.size) { _, s in sizeChanged(s) }
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in
                if keyboardFrame == nil, stageSize.width > 50 { keyboardFrame = stageSize; fitTask?.cancel() }
            }
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in
                keyboardFrame = nil
                sizeChanged(geo.size)
            }
        }
        .clipped()
    }

    // MARK: Zoom

    private let maxZoom: CGFloat = 5

    /// The picture as shown: the stage's picture, zoomed and moved, never leaving a gap at its edges.
    private func shownRect(_ base: CGRect, in size: CGSize) -> CGRect {
        guard zoom > 1.001 else { return base }
        return clamped(CGRect(x: zoomOrigin.x, y: zoomOrigin.y, width: base.width * zoom, height: base.height * zoom), base: base, in: size)
    }

    private func clamped(_ r: CGRect, base: CGRect, in size: CGSize) -> CGRect {
        var r = r
        r.origin.x = r.width > size.width ? min(0, max(size.width - r.width, r.minX)) : (size.width - r.width) / 2
        r.origin.y = r.height > size.height ? min(0, max(size.height - r.height, r.minY)) : base.minY
        return r
    }

    /// Two fingers: zoom around the point where the pinch started.
    private func pinch(_ g: MagnifyGesture.Value, base: CGRect, shown: CGRect, in size: CGSize) {
        if pinchStart == nil { pinchStart = (zoom, shown.origin) }
        guard let start = pinchStart else { return }
        let z = min(maxZoom, max(1, start.zoom * g.magnification))
        let a = g.startLocation
        let k = z / start.zoom
        let o = CGPoint(x: a.x - (a.x - start.origin.x) * k, y: a.y - (a.y - start.origin.y) * k)
        zoom = z
        zoomOrigin = clamped(CGRect(origin: o, size: CGSize(width: base.width * z, height: base.height * z)), base: base, in: size).origin
    }

    private func pinchEnded() {
        pinchStart = nil
        if zoom < 1.05 { withAnimation(.easeOut(duration: 0.15)) { zoom = 1 } }
        browser.sendZoom(zoom)
    }

    /// One finger while zoomed: move the zoomed picture first; what is left over (at its edge) scrolls the page.
    private func pan(_ d: CGSize, base: CGRect, in size: CGSize) -> CGSize {
        guard zoom > 1.001 else { return d }
        let now = shownRect(base, in: size)
        let moved = clamped(now.offsetBy(dx: d.width, dy: d.height), base: base, in: size)
        zoomOrigin = moved.origin
        return CGSize(width: d.width - (moved.minX - now.minX), height: d.height - (moved.minY - now.minY))
    }

    /// The menu's Zoom in / Zoom out: around the middle of the stage.
    private func zoomBy(_ f: CGFloat) {
        let size = stageSize
        let base = imageRect(in: size)
        let now = shownRect(base, in: size)
        let z = min(maxZoom, max(1, zoom * f))
        let c = CGPoint(x: size.width / 2, y: size.height / 2)
        let k = z / zoom
        let o = CGPoint(x: c.x - (c.x - now.minX) * k, y: c.y - (c.y - now.minY) * k)
        withAnimation(.easeOut(duration: 0.2)) {
            zoom = z
            zoomOrigin = clamped(CGRect(origin: o, size: CGSize(width: base.width * z, height: base.height * z)), base: base, in: size).origin
        }
        if z <= 1.001 { zoom = 1 }
        browser.sendZoom(zoom)
    }

    private func resetZoom() {
        zoom = 1
        zoomOrigin = .zero
        pinchStart = nil
        browser.sendZoom(1)
    }

    // MARK: Files for the page

    /// Photos as JPEG (many sites refuse HEIC), videos as they are.
    private func sendPhotos(_ items: [PhotosPickerItem]) async {
        uploading = true
        var files: [(name: String, data: Data)] = []
        for (i, item) in items.enumerated() {
            guard let data = try? await item.loadTransferable(type: Data.self) else { continue }
            let type = item.supportedContentTypes.first
            if type?.conforms(to: .image) == true, let img = UIImage(data: data), let jpg = img.jpegData(compressionQuality: 0.9) {
                files.append(("Photo-\(i + 1).jpg", jpg))
            } else {
                files.append(("Video-\(i + 1).\(type?.preferredFilenameExtension ?? "mov")", data))
            }
        }
        upload(files)
    }

    private func upload(_ files: [(name: String, data: Data)]) {
        let total = files.reduce(0) { $0 + $1.data.count }
        if total > 50 * 1024 * 1024 {
            browser.error = tr("Files up to 50 MB.")
            browser.sendFiles([])
            return
        }
        uploading = !files.isEmpty
        browser.sendFiles(files)
    }

    // MARK: Long-press

    /// A finger held still for a moment: a right-click on the page (its own menu), else the phone's menu for it.
    private func armLongPress(_ id: Int, rect: CGRect) {
        Task {
            try? await Task.sleep(for: .milliseconds(550))
            guard drag.longPress(id, rect: rect, browser: browser) else { return }
            Haptics.medium()
        }
    }

    @ViewBuilder private func contextActions(_ c: LiveContext) -> some View {
        if let link = c.link {
            Button(tr("Open in new tab")) { browser.send(["t": "newtab", "url": link]) }
            Button(tr("Open")) { browser.send(["t": "nav", "url": link]) }
            Button(tr("Copy link")) { UIPasteboard.general.string = link }
        }
        if let image = c.image {
            Button(tr("Open image in new tab")) { browser.send(["t": "newtab", "url": image]) }
            Button(tr("Copy image address")) { UIPasteboard.general.string = image }
        }
        if let text = c.text { Button(tr("Copy")) { UIPasteboard.general.string = text } }
        if c.editable {
            Button(tr("Paste")) { if let t = UIPasteboard.general.string { browser.type(t) } }
            Button(tr("Select all")) { browser.send(["t": "shortcut", "key": "a"]) }
        }
        Button(tr("Cancel"), role: .cancel) {}
    }

    // MARK: Text fields

    /// A tap focused a text field: the keyboard comes up with the keys that fit it. A tap elsewhere puts away a
    /// keyboard that came up this way (one opened with the keyboard button stays).
    private func focusChanged(_ f: LiveFocus?) {
        guard let f else { return }
        if f.editable {
            keyboardKind = f.kind
            if !keyboard { keyboard = true; autoKeyboard = true }
        } else if !f.frame, autoKeyboard {
            keyboard = false
            autoKeyboard = false
        }
    }

    /// Where the picture sits in the stage: as wide as the stage, aspect kept (fit on: the page has the stage's size).
    private func imageRect(in size: CGSize) -> CGRect {
        let p = browser.page
        guard p.width > 0, p.height > 0, size.width > 0, size.height > 0 else { return CGRect(origin: .zero, size: size) }
        let scale = min(size.width / p.width, size.height / p.height)
        let w = p.width * scale, h = p.height * scale
        return CGRect(x: (size.width - w) / 2, y: 0, width: w, height: h)
    }

    /// Re-fit when the stage changes size (rotation; not the keyboard), a moment after it settles.
    private func sizeChanged(_ s: CGSize) {
        guard keyboardFrame == nil else { return } // the keyboard came up: keep the page as it was
        stageSize = s
        guard fitOn, s.width > 50, s.height > 50 else { return }
        fitTask?.cancel()
        fitTask = Task {
            try? await Task.sleep(for: .milliseconds(200))
            if !Task.isCancelled, keyboardFrame == nil { browser.sendFit(s) }
        }
    }

    // MARK: Status

    private var statusBar: some View {
        HStack(spacing: 8) {
            Dot(tone: browser.status == "Connected" && browser.error == nil ? .ok : .muted, size: .sm) // i18n-ignore: compares the state
            if let e = browser.error {
                Text(e).foregroundStyle(Palette.danger).lineLimit(2)
            } else if uploading {
                Text(tr("Sending the file to the page…")).foregroundStyle(Palette.inkMuted).shimmer()
            } else if let s = browser.state, !s.running {
                Text(tr("The server browser is not running.")).foregroundStyle(Palette.inkMuted)
            } else {
                Text(browser.state?.title.isEmpty == false ? browser.state!.title : tr(browser.status)).foregroundStyle(Palette.inkMuted).lineLimit(1)
            }
            Spacer(minLength: 0)
        }
        .font(.caption)
        .padding(.horizontal, 14).frame(height: 32)
        .background(Palette.surface)
    }

    private func tabTitle(_ t: LiveTab) -> String { t.title.isEmpty ? (t.url.isEmpty ? tr("New tab") : t.url) : t.title }
}

/// One finger is a real touch on the page: taps, scrolling, swipes, sliders, drag and drop, holding a button.
/// Zoomed in, a drag first moves the zoomed picture and scrolls the page at its edge (a tap is still a tap).
/// A pinch cancels the touch: nothing more reaches the page until every finger is up.
struct DragTracker {
    private var last: CGPoint?
    private var moved = false
    private var cancelled = false
    /// The touch went to the page (not zoomed when it started).
    private var touching = false
    private var started = false
    private var lastSent: CGPoint?
    /// The current touch (for the long-press timer) and how far it went from where it started.
    private var pressID = 0
    private var travel: CGFloat = 0
    private var holdPoint: CGPoint?

    /// A point on the picture → CSS pixels of the page.
    static func toPage(_ p: CGPoint, rect: CGRect, page: CGSize) -> CGPoint {
        guard rect.width > 0, rect.height > 0 else { return .zero }
        return CGPoint(x: ((p.x - rect.minX) * page.width / rect.width).rounded(), y: ((p.y - rect.minY) * page.height / rect.height).rounded())
    }

    /// `pan`: moves the zoomed picture by a finger's step and returns the part it could not take (that scrolls).
    /// Returns the touch's id when it just started (the caller arms the long-press timer with it).
    @MainActor @discardableResult
    mutating func changed(_ g: DragGesture.Value, rect: CGRect, browser: LiveBrowser, blocked: Bool, zoomed: Bool, pan: (CGSize) -> CGSize) -> Int? {
        travel = max(travel, hypot(g.translation.width, g.translation.height))
        if blocked, !cancelled {
            cancelled = true
            if touching { browser.touch("touchCancel"); touching = false }
        }
        if cancelled { return nil }
        var startedNow: Int?
        if !started {
            started = true
            pressID += 1
            startedNow = pressID
            holdPoint = g.startLocation
            guard rect.contains(g.startLocation) else { cancelled = true; return nil }
            if !zoomed {
                touching = true
                let p = DragTracker.toPage(g.startLocation, rect: rect, page: browser.page)
                browser.touch("touchStart", at: p)
                lastSent = p
            }
        }
        if touching {
            let p = DragTracker.toPage(g.location, rect: rect, page: browser.page)
            if let l = lastSent, abs(l.x - p.x) < 1, abs(l.y - p.y) < 1 { return startedNow }
            browser.touch("touchMove", at: p)
            lastSent = p
            return startedNow
        }
        let prev = last ?? g.startLocation
        if !moved, abs(g.translation.width) + abs(g.translation.height) > 8 { moved = true }
        if moved {
            let rest = pan(CGSize(width: g.location.x - prev.x, height: g.location.y - prev.y))
            let dx = -rest.width * browser.page.width / max(rect.width, 1)
            let dy = -rest.height * browser.page.height / max(rect.height, 1)
            if abs(dx) > 0.01 || abs(dy) > 0.01 { browser.scroll(at: DragTracker.toPage(g.startLocation, rect: rect, page: browser.page), dx: dx, dy: dy) }
            last = g.location
        }
        return startedNow
    }

    /// The long-press timer fired: when this touch is still down and held still, it becomes a right-click and the
    /// rest of the touch is ignored. Returns whether it did.
    @MainActor mutating func longPress(_ id: Int, rect: CGRect, browser: LiveBrowser) -> Bool {
        guard id == pressID, started, !cancelled, travel < 10, let p = holdPoint else { return false }
        if touching { browser.touch("touchCancel"); touching = false }
        cancelled = true
        browser.contextMenu(at: DragTracker.toPage(p, rect: rect, page: browser.page))
        return true
    }

    @MainActor mutating func ended(_ g: DragGesture.Value, rect: CGRect, browser: LiveBrowser) {
        if touching {
            browser.touch("touchEnd")
        } else if !cancelled, !moved, rect.contains(g.location) {
            browser.tap(DragTracker.toPage(g.location, rect: rect, page: browser.page))
        }
        last = nil
        lastSent = nil
        moved = false
        cancelled = false
        touching = false
        started = false
        travel = 0
        holdPoint = nil
    }
}

// MARK: - Keyboard

/// A hidden view that takes the keyboard: letters and dictation go in as text, Return as Enter, delete as Backspace;
/// a bar above the keyboard has Tab, Esc and the arrows. A hardware keyboard (iPad) works too.
private struct KeyInput: UIViewRepresentable {
    @Binding var active: Bool
    /// The focused field's kind ("email", "number", "url", …): the keyboard that fits it.
    var kind = "text"
    let onText: (String) -> Void
    let onKey: (String) -> Void

    func makeUIView(context: Context) -> KeyInputView {
        let v = KeyInputView()
        v.onText = onText
        v.onKey = onKey
        v.onResign = { [binding = $active] in if binding.wrappedValue { binding.wrappedValue = false } }
        return v
    }

    func updateUIView(_ v: KeyInputView, context: Context) {
        v.onText = onText
        v.onKey = onKey
        v.setKind(kind)
        DispatchQueue.main.async {
            if active, !v.isFirstResponder { v.becomeFirstResponder() }
            if !active, v.isFirstResponder { v.resignFirstResponder() }
        }
    }
}

final class KeyInputView: UIView, UIKeyInput {
    var onText: ((String) -> Void)?
    var onKey: ((String) -> Void)?
    var onResign: (() -> Void)?

    // UITextInputTraits: no autocorrect or capitals (they would change what goes into the page).
    var autocorrectionType: UITextAutocorrectionType = .no
    var autocapitalizationType: UITextAutocapitalizationType = .none
    var spellCheckingType: UITextSpellCheckingType = .no
    var smartQuotesType: UITextSmartQuotesType = .no
    var smartDashesType: UITextSmartDashesType = .no
    var smartInsertDeleteType: UITextSmartInsertDeleteType = .no
    var keyboardType: UIKeyboardType = .default
    var returnKeyType: UIReturnKeyType = .default

    override var canBecomeFirstResponder: Bool { true }
    var hasText: Bool { true } // so delete always reaches deleteBackward

    func insertText(_ text: String) {
        if text == "\n" { onKey?("Enter") } else { onText?(text) }
    }

    func deleteBackward() { onKey?("Backspace") }

    override func resignFirstResponder() -> Bool {
        let r = super.resignFirstResponder()
        onResign?()
        return r
    }

    private lazy var bar: UIView = {
        let keys: [(String, String)] = [("Tab", "Tab"), ("Esc", "Escape"), ("←", "ArrowLeft"), ("↑", "ArrowUp"), ("↓", "ArrowDown"), ("→", "ArrowRight")]
        let stack = UIStackView()
        stack.axis = .horizontal
        stack.distribution = .fillEqually
        stack.spacing = 6
        for (title, key) in keys {
            var c = UIButton.Configuration.gray()
            c.title = title
            c.cornerStyle = .medium
            let b = UIButton(configuration: c, primaryAction: UIAction { [weak self] _ in self?.onKey?(key) })
            b.accessibilityLabel = key
            stack.addArrangedSubview(b)
        }
        var done = UIButton.Configuration.filled()
        done.image = UIImage(systemName: "keyboard.chevron.compact.down")
        done.cornerStyle = .medium
        stack.addArrangedSubview(UIButton(configuration: done, primaryAction: UIAction { [weak self] _ in _ = self?.resignFirstResponder() }))
        let wrap = UIInputView(frame: CGRect(x: 0, y: 0, width: 320, height: 48), inputViewStyle: .keyboard)
        stack.translatesAutoresizingMaskIntoConstraints = false
        wrap.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: wrap.leadingAnchor, constant: 8),
            stack.trailingAnchor.constraint(equalTo: wrap.trailingAnchor, constant: -8),
            stack.topAnchor.constraint(equalTo: wrap.topAnchor, constant: 6),
            stack.bottomAnchor.constraint(equalTo: wrap.bottomAnchor, constant: -6),
        ])
        return wrap
    }()

    override var inputAccessoryView: UIView? { bar }

    // A hardware keyboard: the keys that are not text.
    override var keyCommands: [UIKeyCommand]? {
        let map: [(String, String)] = [(UIKeyCommand.inputLeftArrow, "ArrowLeft"), (UIKeyCommand.inputRightArrow, "ArrowRight"),
                                       (UIKeyCommand.inputUpArrow, "ArrowUp"), (UIKeyCommand.inputDownArrow, "ArrowDown"),
                                       (UIKeyCommand.inputEscape, "Escape"), ("\t", "Tab"),
                                       (UIKeyCommand.inputPageUp, "PageUp"), (UIKeyCommand.inputPageDown, "PageDown"),
                                       (UIKeyCommand.inputHome, "Home"), (UIKeyCommand.inputEnd, "End")]
        return map.map { input, key in
            let c = UIKeyCommand(input: input, modifierFlags: [], action: #selector(hardwareKey(_:)))
            c.wantsPriorityOverSystemBehavior = true
            c.title = key
            return c
        }
    }

    @objc private func hardwareKey(_ c: UIKeyCommand) { onKey?(c.title) }

    func setKind(_ kind: String) {
        let t: UIKeyboardType
        switch kind {
        case "email": t = .emailAddress
        case "url": t = .URL
        case "number", "tel": t = .numbersAndPunctuation // has Return, unlike the number pad
        case "search": t = .webSearch
        default: t = .default
        }
        guard t != keyboardType else { return }
        keyboardType = t
        if isFirstResponder { reloadInputViews() }
    }
}

// MARK: - Entry points

extension EnvironmentValues {
    /// Set where the screen shows two pages (the open iPhone Duo, an iPad): the server browser opens on the right page
    /// and the chat moves to the left one, instead of the browser covering the whole screen. The value is the page to
    /// open (nil: what is open).
    @Entry var browserBeside: ((String?) -> Void)? = nil
}

/// "Open server browser": on an ask card that names a sign-in page, in the task list.
struct LiveBrowserButton: View {
    @EnvironmentObject var store: Store
    let url: String?
    var taskId: String? = nil
    @State private var open = false
    @Environment(\.browserBeside) private var beside

    var body: some View {
        Button { if let beside { beside(url) } else { open = true } } label: {
            HStack(spacing: 8) {
                Image(systemName: "globe")
                Text(tr("Open server browser")).font(.subheadline.weight(.semibold))
                Spacer(minLength: 4)
                if let host = url.flatMap({ URL(string: $0)?.host }) { Text(host).font(.caption).opacity(0.7).lineLimit(1) }
            }
            .padding(.horizontal, 14).frame(height: 42)
            .foregroundStyle(Palette.onInk)
            .background(Palette.ink, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(PressableStyle())
        .fullScreenCover(isPresented: $open) { if let api = store.api { LiveBrowserView(api: api, url: url, taskId: taskId) } }
    }
}
