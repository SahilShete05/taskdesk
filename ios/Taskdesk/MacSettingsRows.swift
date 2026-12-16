import SwiftUI

/// The rows of Settings › Your computer that the web has too (web/Mac.tsx, web/ImportComputer.tsx): Import from your
/// computer, Your Chrome and the Command history. The same calls as the web (server/routes/computerimport.ts,
/// routes/browser.ts `chromebridge`, routes/mac.ts `log`); the phone listener allows them (server/mobile.ts).

/// One command that ran on the person's computer (server/macchannel.ts `LogEntry`, newest first in GET /api/mac).
struct MacLogEntry: Decodable, Identifiable {
    var at: Double
    var command: String
    var mac: String?
    var taskTitle: String?
    var approvedBy: String?
    var exitCode: Int?
    var ms: Double?
    var secret: Bool?
    var error: String?
    var id: String { "\(at):\(command)" } // i18n-ignore
}

/// The log part of GET /api/mac (MacPage in API.swift reads the rest of the same answer).
struct MacLogPage: Decodable { var log: [MacLogEntry]? }

/// GET /api/chromebridge: the Taskdesk extension in the person's own Chrome (browser_mac).
struct ChromeBridgeInfo: Decodable {
    struct Claim: Decodable { var cid: String?; var label: String?; var title: String? }
    var connected: Bool
    var version: String?
    var extensionVersion: String?
    var tabCount: Int?
    var claims: [Claim]?
    /// The paired computer is online (Developer install and Update & reload run there).
    var macOnline: Bool?
    /// The extension in the Chrome Web Store (empty until it is published).
    var storeUrl: String?
    /// The default paired computer, where Open on my computer opens the store page (nil: none paired).
    struct Computer: Decodable { var name: String; var platform: String?; var online: Bool }
    var computer: Computer?
}

/// GET /api/macbrowser: the Taskdesk Chrome (a Chrome profile of its own on the person's Mac, server/macbrowser.ts).
/// On a server the answer comes from the paired Mac over the computer channel.
struct MacBrowserInfo: Decodable {
    struct Share: Decodable { var on: Bool; var until: Double?; var error: String? }
    var running: Bool
    var server: String?
    var ssh: String?
    var appServer: Bool?
    var share: Share
}
/// GET /api/macbrowser/sites: the sites the Taskdesk Chrome has cookies for (`blocked`: why it cannot be sent).
struct MacBrowserSites: Decodable {
    struct Site: Decodable, Identifiable { var site: String; var cookies: Int; var blocked: String?; var id: String { site } }
    var running: Bool?
    var sites: [Site]
}
/// GET /api/macbrowser/preview: the cookie names of one site (never values).
struct MacBrowserPreview: Decodable {
    struct Cookie: Decodable { var name: String }
    var blocked: String?
    var cookies: [Cookie]
}
/// POST /api/macbrowser/send: what went to the server's browser, and whether the site still showed a sign-in page there.
struct MacBrowserSent: Decodable {
    struct Check: Decodable { var signedOut: Bool }
    var site: String
    var cookies: Int
    var check: Check?
}

/// POST /api/chromebridge/code: a one-time connect code (10 minutes, once) to paste into the extension on the computer.
struct ChromeBridgeOffer: Decodable { var pasteCode: String; var storeUrl: String? }

/// POST /api/chromebridge/install: the extension written on the person's computer (and reloaded when it was connected).
struct ChromeBridgeInstall: Decodable { var dir: String?; var openedChrome: Bool?; var reloaded: Bool? }

/// POST /api/chromebridge/open-store: the extension's Chrome Web Store page opened on the person's computer
/// (`openedChrome` false: Chrome was not found there, so its default browser has it).
struct ChromeStoreOpened: Decodable { var computer: String?; var openedChrome: Bool? }

/// Import from your computer (GET /api/import-computer): the paired computer, what a scan found, the last results.
struct ImportComputerState: Decodable {
    struct Computer: Decodable { var id: String; var name: String; var platform: String?; var online: Bool }
    struct Part: Decodable, Identifiable {
        var id: String
        var title: String
        var detail: String
        var importable: Bool
        var tick: Bool
        var why: String?
        var here: Bool?
        var none: Bool?
    }
    struct Scan: Decodable { var computer: Computer; var at: Double; var parts: [Part] }
    struct Result: Decodable, Identifiable { var id: String; var state: String; var detail: String }
    struct LastRun: Decodable { var at: Double; var computer: String; var results: [Result] }
    var available: Bool?
    var computer: Computer?
    var scan: Scan?
    var result: LastRun?
}

extension API {
    /// The raw GET /api/mac, so MacView reads MacPage and the log from one answer.
    func macRaw() async throws -> Data { try await send("/api/mac", timeout: 15) }
    func chromeBridge() async throws -> ChromeBridgeInfo {
        try JSONDecoder().decode(ChromeBridgeInfo.self, from: await send("/api/chromebridge", timeout: 15))
    }
    /// Reload the extension in Chrome (`ok` false: it is not connected).
    func chromeBridgeReload() async throws -> Bool {
        struct R: Decodable { var ok: Bool }
        return try JSONDecoder().decode(R.self, from: await send("/api/chromebridge/reload", method: "POST", body: [:], timeout: 20)).ok
    }
    /// Connect: a one-time code the extension on the computer takes (POST /api/chromebridge/code).
    func chromeBridgeCode() async throws -> ChromeBridgeOffer {
        try JSONDecoder().decode(ChromeBridgeOffer.self, from: await send("/api/chromebridge/code", method: "POST", body: [:], timeout: 20))
    }
    /// Developer install, or Update & reload while connected: the paired computer writes the extension's files.
    func chromeBridgeInstall() async throws -> ChromeBridgeInstall {
        try JSONDecoder().decode(ChromeBridgeInstall.self, from: await send("/api/chromebridge/install", method: "POST", body: [:], timeout: 40))
    }
    /// Open on my computer: the extension's Chrome Web Store page in Chrome on the paired computer.
    func chromeBridgeOpenStore() async throws -> ChromeStoreOpened {
        try JSONDecoder().decode(ChromeStoreOpened.self, from: await send("/api/chromebridge/open-store", method: "POST", body: [:], timeout: 30))
    }
    // The Taskdesk Chrome (routes/browser.ts `macbrowser`): on a server each call runs on the paired Mac.
    func macBrowser() async throws -> MacBrowserInfo {
        try JSONDecoder().decode(MacBrowserInfo.self, from: await send("/api/macbrowser", timeout: 70))
    }
    func macBrowserSites() async throws -> MacBrowserSites {
        try JSONDecoder().decode(MacBrowserSites.self, from: await send("/api/macbrowser/sites", timeout: 70))
    }
    func macBrowserPreview(_ site: String) async throws -> MacBrowserPreview {
        let q = site.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? ""
        return try JSONDecoder().decode(MacBrowserPreview.self, from: await send("/api/macbrowser/preview?site=\(q)", timeout: 70))
    }
    /// Opens the Taskdesk Chrome on the computer (the person signs in there).
    func macBrowserOpen() async throws -> MacBrowserInfo {
        try JSONDecoder().decode(MacBrowserInfo.self, from: await send("/api/macbrowser/open", method: "POST", body: [:], timeout: 70))
    }
    /// Send login to server: one site's cookies and storage from the Taskdesk Chrome to the server's browser.
    func macBrowserSend(_ site: String) async throws -> MacBrowserSent {
        try JSONDecoder().decode(MacBrowserSent.self, from: await send("/api/macbrowser/send", method: "POST", body: ["site": site], timeout: 150))
    }
    /// Share with the server's agents (on: an SSH tunnel for 2 hours) or stop.
    func macBrowserShare(_ on: Bool) async throws -> MacBrowserInfo {
        try JSONDecoder().decode(MacBrowserInfo.self, from: await send("/api/macbrowser/share", method: "POST", body: ["on": on], timeout: 150))
    }
    /// Disconnect: a new token, so the extension must be connected again on the computer.
    func chromeBridgeRotate() async throws {
        _ = try await send("/api/chromebridge/rotate", method: "POST", body: [:], timeout: 20)
    }
    func importComputer() async throws -> ImportComputerState {
        try JSONDecoder().decode(ImportComputerState.self, from: await send("/api/import-computer", timeout: 20))
    }
    func importComputerScan(mac: String?) async throws -> ImportComputerState.Scan {
        var body: [String: Any] = [:]
        if let mac { body["mac"] = mac }
        return try JSONDecoder().decode(ImportComputerState.Scan.self, from: await send("/api/import-computer/scan", method: "POST", body: body, timeout: 120))
    }
    func importComputerRun(parts: [String], mac: String?) async throws -> [ImportComputerState.Result] {
        struct R: Decodable { var results: [ImportComputerState.Result] }
        var body: [String: Any] = ["parts": parts]
        if let mac { body["mac"] = mac }
        return try JSONDecoder().decode(R.self, from: await send("/api/import-computer/run", method: "POST", body: body, timeout: 300)).results
    }
}

/// Settings › Your computer › Import from your computer: read what the computer has (names and counts only), tick
/// parts, import them. A password export file is picked in Taskdesk on the computer or the web (it needs a file and a
/// vault picked there).
struct ImportComputerView: View {
    @EnvironmentObject var store: Store
    @State private var state: ImportComputerState?
    @State private var scan: ImportComputerState.Scan?
    @State private var ticks: Set<String> = []
    @State private var results: [ImportComputerState.Result]?
    @State private var busy: String?
    @State private var error: String?
    @State private var failed = false

    var body: some View {
        List {
            if let error { Section { Text(error).foregroundStyle(.red).font(.subheadline) } }
            if let s = state {
                if let c = s.computer, c.online {
                    online(c)
                } else {
                    Section(s.computer.map { tr("{name} is not connected", ["name": $0.name]) } ?? tr("No computer is connected yet")) {
                        Text(s.computer == nil ? tr("Open the Taskdesk desktop app on your computer (Mac, Windows or Linux) with this server set, then trust it here once.") : tr("Open the desktop app on it with this server set. The list shows here once it is connected."))
                            .font(.subheadline).foregroundStyle(.secondary)
                    }
                }
            } else if error == nil {
                Section { SkeletonRows(count: 3) }
            }
        }
        .navigationTitle(tr(SettingsTree.Mac.importFromComputer))
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await load() }
        .task { await load() }
    }

    @ViewBuilder private func online(_ c: ImportComputerState.Computer) -> some View {
        Section {
            if let scan {
                ForEach(scan.parts) { p in partRow(p) }
            } else if busy != "scan" {
                VStack(alignment: .leading, spacing: 4) {
                    Text(failed ? tr("Could not read {name}", ["name": c.name]) : tr("{name} has not been read yet", ["name": c.name])).font(.subheadline.weight(.semibold))
                    Text(tr("Read shows what {name} has: only names and counts. {name} asks you once to allow it. Nothing is copied until you pick parts and import.", ["name": c.name]))
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
            Button {
                Task { await doScan(c) }
            } label: {
                if busy == "scan" { ShimmerText(tr("Reading…"), font: .body) } else { Text(scan == nil ? tr("Read my computer") : tr("Read it again")) }
            }
            .disabled(busy != nil)
        } header: { Text(tr("On {name}", ["name": c.name])) } footer: {
            if scan?.parts.contains(where: { $0.id == "passwords" && $0.importable }) == true {
                Text(tr("A password export file is imported in Taskdesk on your computer or the web: there you pick the file and the vault."))
            }
        }
        if let scan {
            Section {
                if let results {
                    Text(tr("{done} imported · {skipped} skipped · {failed} failed", ["done": results.filter { $0.state == "done" }.count, "skipped": results.filter { $0.state == "skipped" }.count, "failed": results.filter { $0.state == "failed" }.count]))
                        .font(.subheadline)
                    Button(tr("Back to the list")) { self.results = nil }
                } else {
                    Button {
                        Task { await run(scan) }
                    } label: {
                        if busy == "run" { ShimmerText(tr("Importing…"), font: .body) } else { Text(tr("Import")) }
                    }
                    .disabled(ticks.isEmpty || busy != nil)
                }
            } footer: {
                if results == nil && ticks.isEmpty { Text(tr("Tick what to import")) }
            }
        }
    }

    /// The parts the phone imports: everything the scan offers but the password file (it needs a file and a vault).
    private func tickable(_ p: ImportComputerState.Part) -> Bool { p.importable && p.id != "passwords" }

    @ViewBuilder private func partRow(_ p: ImportComputerState.Part) -> some View {
        let r = results?.first { $0.id == p.id }
        HStack(alignment: .top, spacing: 10) {
            if tickable(p) {
                Checkbox(on: ticks.contains(p.id))
            } else {
                Image(systemName: "minus.circle").foregroundStyle(.tertiary)
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(tr(p.title)).font(.subheadline.weight(.medium))
                Text(r.map { tr($0.detail) } ?? (p.none == true ? tr("Nothing found") : p.why.map { $0 != p.detail ? "\(tr(p.detail)) · \(tr($0))" : tr(p.detail) } ?? tr(p.detail))) // i18n-ignore
                    .font(.caption).foregroundStyle(r?.state == "failed" ? Color.red : Color.secondary)
            }
            Spacer()
            if p.here == true { Badge(tr("Ready here"), tone: .ok, size: .sm) } else if !p.importable && p.none != true { Text(tr("Not available")).font(.caption).foregroundStyle(.secondary) }
        }
        .contentShape(Rectangle())
        .onTapGesture {
            guard tickable(p), results == nil, busy == nil else { return }
            if ticks.contains(p.id) { ticks.remove(p.id) } else { ticks.insert(p.id) }
        }
        .accessibilityAddTraits(tickable(p) ? .isButton : [])
    }

    private func load() async {
        guard let api = store.api else { return }
        do {
            let s = try await api.importComputer()
            state = s
            if scan == nil, let sc = s.scan { take(sc) }
            if results == nil, let r = s.result, r.computer == s.computer?.id || r.computer == s.computer?.name { results = r.results }
            error = nil
        } catch { self.error = error.localizedDescription }
    }

    private func take(_ s: ImportComputerState.Scan) {
        scan = s
        ticks = Set(s.parts.filter { $0.tick && tickable($0) }.map(\.id))
    }

    private func doScan(_ c: ImportComputerState.Computer) async {
        guard let api = store.api else { return }
        busy = "scan"
        defer { busy = nil }
        do {
            take(try await api.importComputerScan(mac: c.id))
            results = nil
            failed = false
            error = nil
        } catch {
            failed = true
            self.error = error.localizedDescription
        }
    }

    private func run(_ s: ImportComputerState.Scan) async {
        guard let api = store.api, !ticks.isEmpty else { return }
        busy = "run"
        defer { busy = nil }
        do {
            results = try await api.importComputerRun(parts: s.parts.map(\.id).filter { ticks.contains($0) }, mac: s.computer.id)
            error = nil
        } catch { self.error = error.localizedDescription }
    }
}

/// Settings › Your computer › Command history: what ran on the person's computer for the server, newest first.
struct MacLogView: View {
    let log: [MacLogEntry]
    @State private var all = false

    var body: some View {
        List {
            if log.isEmpty { Text(tr("Nothing yet.")).foregroundStyle(.secondary) }
            ForEach(all ? log : Array(log.prefix(15))) { e in
                VStack(alignment: .leading, spacing: 3) {
                    IconLabel(style: .footnote, spacing: 6) {
                        Dot(tone: e.exitCode == 0 ? .ok : .bad)
                    } title: {
                        Text(e.command).font(.footnote.monospaced()).lineLimit(4)
                    }
                    Text(line(e)).font(.caption).foregroundStyle(.secondary)
                }
            }
            if !all && log.count > 15 { Button(tr("Show all {n}", ["n": log.count])) { all = true } }
        }
        .navigationTitle(tr(SettingsTree.Mac.commandHistory))
        .navigationBarTitleDisplayMode(.inline)
    }

    private func line(_ e: MacLogEntry) -> String {
        let rf = RelativeDateTimeFormatter()
        rf.locale = L10n.shared.locale
        var parts: [String] = [e.exitCode.map { tr("exit {code}", ["code": $0]) } ?? (e.error ?? tr("did not run")), rf.localizedString(for: Date(timeIntervalSince1970: e.at / 1000), relativeTo: Date())]
        if let m = e.mac { parts.append(m) }
        if let t = e.taskTitle { parts.append(t) }
        if let w = e.approvedBy { parts.append(tr("approved by {who}", ["who": w])) }
        if e.secret == true { parts.append(tr("output not kept")) }
        return parts.joined(separator: " · ")
    }
}
