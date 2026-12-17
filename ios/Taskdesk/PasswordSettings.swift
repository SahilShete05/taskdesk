import SwiftUI
import LocalAuthentication

/// Settings › Passwords and keys, the blocks the web shows above the connected password managers (web/PasswordVaults.tsx):
/// Your vaults (each vault, New vault, Import), Your devices (the phone and the computers that hold the vaults' keys) and
/// Copy a connected vault in. The vaults themselves open with this phone's sealed copy (PwSession, PasswordVaults.swift);
/// the list of devices, the new vault, the import and the copy go through the web's own calls (server/routes/passwords.ts,
/// allowed for the phone in server/mobile.ts).

/// GET /api/passwords: the person's vaults as the web lists them (no secrets), the import formats, the devices and the
/// connected password managers. `available` false: not a server.
struct PwOverview: Decodable {
    struct Vault: Decodable, Identifiable { var slug: String; var name: String; var level: String; var from: PwSyncFrom?; var id: String { slug } }
    struct Format: Decodable, Identifiable { var id: String; var label: String; var how: String }
    struct Computer: Decodable, Identifiable {
        var publicKey: String
        var host: String
        /// Its channel id (which computer the setup and Give the phone its vaults go to); nil: not connected now.
        var mac: String?
        var online: Bool
        var linked: Bool
        var toShare: Int
        var platform: String?
        /// It still needs the one-time switch to the bound key (web/bindswitch.ts); done on that computer, not here.
        var switchKey: Bool?
        /// Its display name (the only name shown; ComputerName.swift).
        var label: String?
        var shown: String { ComputerName.label(label, host) }
        var id: String { publicKey }
    }
    struct ToSetUp: Decodable, Identifiable { var mac: String; var name: String; var platform: String?; var id: String { mac } }
    struct Connected: Decodable, Identifiable { var slug: String; var name: String; var manager: String; var tier: String; var items: Int?; var id: String { slug } }
    var available: Bool
    var vaults: [Vault]?
    var formats: [Format]?
    var phone: Bool?
    var computers: [Computer]?
    var toSetUp: [ToSetUp]?
    var anyComputer: Bool?
    var connected: [Connected]?
}

/// What an export file holds before it goes in (POST /api/passwords/preview).
struct PwImportPreview: Decodable { var format: String; var label: String; var logins: Int; var cards: Int; var notes: Int; var skipped: Int; var warnings: [String] }
struct PwImportResult: Decodable { var added: Int; var updated: Int; var failed: Int; var skipped: Int; var suggestions: [PwSplit]? }
struct PwCopyResult: Decodable { var added: Int; var updated: Int; var failed: Int }

extension API {
    func passwordsOverview() async throws -> PwOverview { try JSONDecoder().decode(PwOverview.self, from: await send("/api/passwords", timeout: 20)) }
    /// A new vault (`level`: free, approval or never; the last two need a device that holds the key: this phone does).
    func newVault(name: String, level: String) async throws { _ = try await send("/api/passwords/vault", method: "POST", body: ["name": name, "level": level], timeout: 20) }
    /// `data`: the export file in base64, as the web sends it.
    func passwordPreview(fileName: String, data: String) async throws -> PwImportPreview {
        try JSONDecoder().decode(PwImportPreview.self, from: await send("/api/passwords/preview", method: "POST", body: ["fileName": fileName, "data": data], timeout: 60))
    }
    func passwordImport(slug: String, fileName: String, data: String) async throws -> PwImportResult {
        try JSONDecoder().decode(PwImportResult.self, from: await send("/api/passwords/import", method: "POST", body: ["slug": slug, "fileName": fileName, "data": data], timeout: 120))
    }
    func passwordCopy(from: String, to: String, sync: Bool) async throws -> PwCopyResult {
        try JSONDecoder().decode(PwCopyResult.self, from: await send("/api/passwords/copy", method: "POST", body: ["from": from, "to": to, "sync": sync], timeout: 120))
    }
    func passwordStopSync(_ slug: String) async throws { _ = try await send("/api/passwords/stop-sync", method: "POST", body: ["slug": slug], timeout: 20) }
    /// Your devices › Give phone {n} vaults: the computer seals the vaults only it holds to this phone's key (it asks there
    /// first: Touch ID or its own confirmation), so the answer can take minutes (routes/sitelogins.ts computer/share).
    func computerShare(mac: String?) async throws -> (shared: Int, error: String?) {
        let o = try JSONSerialization.jsonObject(with: await send("/api/site-logins/computer/share", method: "POST", body: mac.map { ["mac": $0] } ?? [:], timeout: 330)) as? [String: Any]
        return (o?["shared"] as? Int ?? 0, o?["error"] as? String)
    }
    /// Your devices › Set up: the computer makes its own key for the vaults (in its Secure Enclave, keyring or Windows'
    /// data protection), over the computer channel (routes/sitelogins.ts computer; it answers within 30 s).
    func computerSetUp(mac: String) async throws -> String {
        let o = try JSONSerialization.jsonObject(with: await send("/api/site-logins/computer", method: "POST", body: ["replace": false, "mac": mac], timeout: 60)) as? [String: Any]
        return o?["host"] as? String ?? ""
    }
    /// Your devices › Remove: the computer's copies of the vaults go; the other devices keep theirs.
    func siteLoginsRemoveMac(publicKey: String) async throws { _ = try await send("/api/site-logins/mac/remove", method: "POST", body: ["publicKey": publicKey], timeout: 20) }
}

/// Your vaults: each of the person's vaults (opens with this phone's copy of its key), Open with Face ID or Lock, New
/// vault and Import.
struct OwnVaultsSection: View {
    @EnvironmentObject var store: Store
    @ObservedObject var s: PwSession
    let overview: PwOverview?
    let reload: () async -> Void
    @State private var making = false
    private typealias P = SettingsTree.Passwords

    var body: some View {
        Section {
            if let page = s.page {
                if page.vaults.isEmpty { Text(tr("No vault yet")).foregroundStyle(.secondary) }
                ForEach(page.vaults) { v in
                    NavigationLink { PwVaultView(s: s, slug: v.slug) } label: {
                        HStack {
                            Image(systemName: PwLevel.icon(v.level)).frame(width: 24).foregroundStyle(v.level == "free" ? Color.secondary : Color.green)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(v.name).font(.subheadline.weight(.medium))
                                Text("\(PwLevel.name(v.level)) · " + tr("{n} items", ["n": v.items.filter { !$0.archived }.count]) + (v.from?.sync == true ? " · " + tr("synced") : "")).font(.caption).foregroundStyle(.secondary) // i18n-ignore
                            }
                        }
                    }
                }
                if !page.vaults.isEmpty {
                    if s.unlocked {
                        Button(tr("Lock")) { s.lock() }
                    } else {
                        Button { Task { await s.unlock() } } label: { Label(tr("Open with {biometry}", ["biometry": Biometry.name]), systemImage: "faceid") }
                    }
                }
            } else if let e = s.error {
                Text(e).foregroundStyle(.red).font(.subheadline)
            } else {
                SkeletonRows(count: 2)
            }
            Button { making = true } label: { Label(tr(P.newVault), systemImage: "plus") }
            if let vaults = s.page?.vaults, !vaults.isEmpty {
                NavigationLink { PwImportView(vaults: vaults, reload: reload) } label: { Label(tr(P.importItems), systemImage: "square.and.arrow.down") }
            }
        } header: { Text(tr(P.vaults)) } footer: {
            Text(s.unlocked ? tr("Open until you leave this page.") : tr("To fill passwords in Safari and other apps: iOS Settings › General › AutoFill & Passwords › turn on Taskdesk."))
        }
        .sheet(isPresented: $making) { NewVaultSheet(done: { Task { await reload() } }).environmentObject(store) }
    }
}

/// New vault: a name and how much agents may use it (the web's NewVault). This phone holds the key, so every level works.
struct NewVaultSheet: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    let done: () -> Void
    @State private var name = ""
    @State private var level = "approval"
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField(tr("Vault name, e.g. Work"), text: $name)
                }
                Section {
                    Picker(tr("Level"), selection: $level) {
                        ForEach(PwLevel.all, id: \.self) { l in Label(PwLevel.name(l), systemImage: PwLevel.icon(l)).tag(l) }
                    }
                } footer: { Text(PwLevel.detail(level)) }
                if let error { Section { Text(error).foregroundStyle(.red).font(.subheadline) } }
            }
            .navigationTitle(tr(SettingsTree.Passwords.newVault))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(tr("Cancel")) { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(tr("Make vault")) { Task { await make() } }.disabled(name.trimmingCharacters(in: .whitespaces).isEmpty || busy)
                }
            }
        }
        .presentationDetents([.medium])
    }

    private func make() async {
        guard let api = store.api else { return }
        busy = true
        defer { busy = false }
        do {
            try await api.newVault(name: name.trimmingCharacters(in: .whitespaces), level: level)
            done()
            dismiss()
        } catch { self.error = error.localizedDescription }
    }
}

/// Import, two steps like the web's (web/PasswordVaults.tsx ImportFile): pick the password manager (logos, search; the one
/// used last time first), then its export steps and the file from the phone's Files. The server reads the file (POST
/// /api/passwords/preview), says what it holds, and imports it into one of the vaults after the person's OK. It detects
/// the format itself: a file of another app's export is read as what it is, and the preview says so.
struct PwImportView: View {
    @EnvironmentObject var store: Store
    let vaults: [PwVault]
    let reload: () async -> Void
    @AppStorage("pwImportApp") private var last = ""
    @State private var app: PwApp?
    @State private var q = ""
    @State private var picking = false
    @State private var file: (name: String, data: String)?
    @State private var preview: PwImportPreview?
    @State private var into = ""
    @State private var busy = false
    @State private var error: String?
    @State private var result: String?
    /// Right after an import into a vault that fills at once: Move to a protected vault… (its suggested items).
    @State private var split: (slug: String, name: String, suggestions: [PwSplit])?

    /// The apps in the web's order, the one used last time first; a search keeps those whose name or id matches.
    private var shown: [PwApp] {
        let apps = PwApps.all.sorted { ($0.id == last ? 0 : 1) < ($1.id == last ? 0 : 1) }
        return SearchMatch.rank(apps, q) { [tr($0.name), $0.name, $0.id] }
    }

    var body: some View {
        Group {
            if let app { steps(app) } else { chooser }
        }
        .navigationTitle(tr(SettingsTree.Passwords.importItems))
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { if into.isEmpty { into = vaults.first?.slug ?? "" } }
        .fileImporter(isPresented: $picking, allowedContentTypes: [.item], allowsMultipleSelection: false) { r in
            if case let .success(urls) = r, let url = urls.first { Task { await read(url) } }
        }
        .sheet(isPresented: Binding(get: { split != nil }, set: { if !$0 { split = nil } })) {
            if let sp = split {
                PwSplitView(from: sp.slug, fromName: sp.name, suggestions: sp.suggestions, vaults: vaults) { await reload() }
                    .environmentObject(store)
            }
        }
    }

    private var chooser: some View {
        List {
            if let result { Section { ResultLabel(text: result, ok: true) } }
            Section {
                ForEach(shown) { a in
                    Button { choose(a) } label: {
                        HStack(spacing: 12) {
                            PwAppLogo(app: a)
                            Text(tr(a.name), highlighting: q).foregroundStyle(.primary)
                            Spacer()
                            if a.id == last && q.isEmpty { Text(tr("last time")).font(.caption).foregroundStyle(.secondary) }
                        }
                    }
                }
                if shown.isEmpty { Text(tr("No match. Pick Other (CSV) when your app exports a CSV file.")).font(.subheadline).foregroundStyle(.secondary) }
            } header: { Text(tr("Which password manager do you use?")) }
        }
        .pinnedSearch($q, prompt: tr("Search password managers")) {
            if let first = shown.first { choose(first) }
        }
    }

    private func steps(_ app: PwApp) -> some View {
        List {
            if let error { Section { Text(error).foregroundStyle(.red).font(.subheadline) } }
            Section {
                HStack(spacing: 12) {
                    PwAppLogo(app: app, size: 32)
                    Text(tr("Import from {name}", ["name": tr(app.name)])).font(.headline)
                    Spacer()
                    Button(tr("Change")) { back() }.buttonStyle(.borderless)
                }
                ForEach(Array(app.steps.enumerated()), id: \.offset) { i, step in
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text("\(i + 1).").foregroundStyle(.secondary).monospacedDigit() // i18n-ignore: a number
                        Text(tr(step)).font(.subheadline)
                    }
                }
            }
            Section {
                Button { picking = true } label: {
                    Label(file == nil ? tr("Pick the export file") : file!.name, systemImage: "doc").shimmer(busy && preview == nil)
                }
                .disabled(busy)
            } footer: { Text(tr("Export your passwords from the other app as a file, then pick it here. It goes to your server only and is deleted after the import.")) }
            if let p = preview {
                Section {
                    if !app.formats.contains(p.format) && app.id != "other" {
                        Text(tr("This file is a {format} export, not {app}. Taskdesk reads it as what it is.", ["format": p.label.replacingOccurrences(of: #" \(.*\)$"#, with: "", options: .regularExpression), "app": tr(app.name)])).font(.caption).foregroundStyle(.orange)
                    }
                    LabeledContent(tr("Format"), value: p.label)
                    LabeledContent(tr("Logins"), value: "\(p.logins)") // i18n-ignore
                    if p.cards > 0 { LabeledContent(tr("Cards"), value: "\(p.cards)") } // i18n-ignore
                    if p.notes > 0 { LabeledContent(tr("Notes"), value: "\(p.notes)") } // i18n-ignore
                    if p.skipped > 0 { LabeledContent(tr("Skipped"), value: "\(p.skipped)") } // i18n-ignore
                    ForEach(p.warnings, id: \.self) { w in Text(w).font(.caption).foregroundStyle(.orange) }
                    Picker(tr("Into"), selection: $into) {
                        ForEach(vaults) { v in Text(v.name).tag(v.slug) }
                    }
                    Button { Task { await run() } } label: {
                        Text(tr("Import {n}", ["n": p.logins + p.cards + p.notes])).shimmer(busy)
                    }
                    .disabled(busy || into.isEmpty)
                }
            }
        }
    }

    private func choose(_ a: PwApp) {
        app = a
        last = a.id
        q = ""
        back(keepApp: true)
    }

    private func back(keepApp: Bool = false) {
        if !keepApp { app = nil }
        file = nil
        preview = nil
        error = nil
    }

    private func read(_ url: URL) async {
        guard let api = store.api else { return }
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        error = nil
        result = nil
        preview = nil
        busy = true
        defer { busy = false }
        do {
            let data = try Data(contentsOf: url).base64EncodedString()
            file = (url.lastPathComponent, data)
            preview = try await api.passwordPreview(fileName: url.lastPathComponent, data: data)
        } catch {
            file = nil
            self.error = error.localizedDescription
        }
    }

    private func run() async {
        guard let api = store.api, let f = file else { return }
        busy = true
        defer { busy = false }
        do {
            let r = try await api.passwordImport(slug: into, fileName: f.name, data: f.data)
            result = (r.skipped > 0
                ? tr("Imported: {added} new, {updated} updated, {skipped} skipped (nothing to keep). Delete the export file now: it holds every password in the clear.", ["added": r.added, "updated": r.updated, "skipped": r.skipped])
                : tr("Imported: {added} new, {updated} updated. Delete the export file now: it holds every password in the clear.", ["added": r.added, "updated": r.updated]))
                + (r.failed > 0 ? " " + tr("{n} could not be read.", ["n": r.failed]) : "")
            back()
            if let v = vaults.first(where: { $0.slug == into }), v.level == "free", let sg = r.suggestions, !sg.isEmpty { split = (v.slug, v.name, sg) }
            await reload()
        } catch { self.error = error.localizedDescription }
    }
}

/// Your devices: the devices that hold the vaults' keys (the web's Your devices; `overview` nil: the server has no vaults
/// of its own), then the paired computer as an approver of website logins (`mac`: only on the phone it paired with).
/// Per computer, as on the web: Give phone {n} vaults (the computer seals the vaults only it holds to this phone; it asks
/// there first) and Remove (its copies go; asked here, then {biometry}); a connected computer not set up yet: Set up.
struct PwDevicesSection: View {
    @EnvironmentObject var store: Store
    let overview: PwOverview?
    var mac: VaultMac? = nil
    var logins: WebLoginsPage? = nil
    var reload: () async -> Void = {}
    @State private var busy: String?
    @State private var note: (ok: Bool, text: String)?
    @State private var removing: PwOverview.Computer?
    private typealias P = SettingsTree.Passwords

    var body: some View {
        Section {
            if let note { ResultLabel(text: note.text, ok: note.ok) }
            if let overview {
                LabeledContent(tr(P.phone), value: overview.phone == true ? tr("Ready") : tr("Not set up"))
                let computers = overview.computers ?? []
                let toSetUp = overview.toSetUp ?? []
                ForEach(computers) { c in computerRow(c) }
                ForEach(toSetUp) { t in setUpRow(t) }
                if computers.isEmpty && toSetUp.isEmpty {
                    LabeledContent(tr(P.computers), value: overview.anyComputer == true ? tr("Open Taskdesk on your computer to set it up") : tr("Connect a computer first"))
                }
            }
            if let mac { ComputerLoginsRows(mac: mac, logins: logins, reload: reload) }
        } header: {
            Text(tr(P.devices))
                .confirmationDialog(tr("Remove {host}?", ["host": removing?.shown ?? ""]), isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), titleVisibility: .visible) {
                    Button(tr("Remove"), role: .destructive) { if let c = removing { Task { await remove(c) } } }
                } message: { Text(tr("Remove this computer: its copies of your vaults go, your other devices keep theirs")) }
        } footer: {
            Text(tr("Each device keeps its own key for the vaults that ask you, and works on its own. Set up as many computers as you like; link your phone with each and they show the same vaults. A request goes to all of them, and any one decides."))
        }
    }

    private func computerRow(_ c: PwOverview.Computer) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(c.shown).font(.subheadline.weight(.medium))
            Text([c.online ? tr("Online") : tr("Offline"), c.linked ? tr("Linked with your phone") : tr("Not linked with your phone"), c.toShare > 0 ? tr("{n} vaults only there", ["n": c.toShare]) : ""].filter { !$0.isEmpty }.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary) // i18n-ignore
            HStack(spacing: 16) {
                if c.linked && c.toShare > 0 {
                    Button { Task { await share(c) } } label: {
                        if busy == "share-" + c.publicKey {
                            Text(tr("Waiting for {host}…", ["host": c.shown])).shimmer()
                        } else { Text(tr("Give phone {n} vaults", ["n": c.toShare])) }
                    }
                    .disabled(busy != nil || !c.online)
                }
                Button(tr("Remove"), role: .destructive) { removing = c }.disabled(busy != nil)
            }
            .font(.caption.weight(.semibold))
            .buttonStyle(.borderless)
            if c.linked && c.toShare > 0 && !c.online {
                Text(tr("{host} is offline: open Taskdesk there to give your phone its vaults.", ["host": c.shown])).font(.caption).foregroundStyle(.orange)
            }
            // The one-time switch to the bound key runs on that computer (Touch ID there); the phone only says so.
            if c.switchKey == true {
                Label(tr("{host} needs a one-time security switch; open Taskdesk on it", ["host": c.shown]), systemImage: "lock.shield").font(.caption).foregroundStyle(.orange)
            }
        }
    }

    /// A connected computer not set up yet: Set up starts it there (the web's "Set up" in Your devices).
    private func setUpRow(_ t: PwOverview.ToSetUp) -> some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(t.name).font(.subheadline.weight(.medium))
                Text(setUpSub(t.platform)).font(.caption).foregroundStyle(.secondary)
            }
            Spacer()
            Button { Task { await setUp(t) } } label: {
                if busy == "setup-" + t.mac { Text(tr("Setting up…")).shimmer() } else { Text(tr("Set up")) }
            }
            .font(.caption.weight(.semibold))
            .buttonStyle(.borderless)
            .disabled(busy != nil)
        }
    }

    /// How that computer keeps its key and asks (the web's setUpSub).
    private func setUpSub(_ platform: String?) -> String {
        switch platform {
        case "windows": return tr("Keeps the key with Windows' data protection; approves with Windows Hello, or a confirmation where Hello is not set up")
        case "linux": return tr("Keeps the key in your keyring (or a file only you can read); approves with a confirmation, as Linux has no Touch ID")
        default: return tr("Keeps the key in its Secure Enclave; approves with Touch ID")
        }
    }

    private func setUp(_ t: PwOverview.ToSetUp) async {
        guard let api = store.api else { return }
        busy = "setup-" + t.mac
        note = nil
        defer { busy = nil }
        do {
            let host = try await api.computerSetUp(mac: t.mac)
            note = (true, tr("{host} is set up for your vaults.", ["host": host.isEmpty ? t.name : host]))
            await reload()
        } catch { note = (false, error.localizedDescription) }
    }

    private func share(_ c: PwOverview.Computer) async {
        guard let api = store.api else { return }
        busy = "share-" + c.publicKey
        note = nil
        defer { busy = nil }
        do {
            let r = try await api.computerShare(mac: c.mac)
            if let e = r.error { note = (false, e) } else if r.shared > 0 { note = (true, tr("Your phone has the vaults of {host} now.", ["host": c.shown])) } else { note = (false, tr("{host} did not give any vault. Approve it there, then try again.", ["host": c.shown])) }
            await reload()
        } catch { note = (false, error.localizedDescription) }
    }

    private func remove(_ c: PwOverview.Computer) async {
        removing = nil
        guard let api = store.api else { return }
        // A destructive change of the vaults' keys: the phone's owner confirms it ({biometry} or the passcode).
        do { try await LAContext().evaluatePolicy(.deviceOwnerAuthentication, localizedReason: tr("Remove {host} from your vaults", ["host": c.shown])) } catch { return }
        busy = "remove-" + c.publicKey
        defer { busy = nil }
        do {
            try await api.siteLoginsRemoveMac(publicKey: c.publicKey)
            note = (true, tr("{host} removed: its copies are gone, your other devices keep approving.", ["host": c.shown]))
            await reload()
        } catch { note = (false, error.localizedDescription) }
    }
}

/// Copy a connected vault in: every login of a connected vault that fills at once into one of the person's vaults, kept
/// in sync every 6 hours (the web's CopyConnected).
struct PwCopyInSection: View {
    @EnvironmentObject var store: Store
    let overview: PwOverview
    let reload: () async -> Void
    @State private var from = ""
    @State private var to = ""
    @State private var sync = true
    @State private var busy = false
    @State private var note: (ok: Bool, text: String)?

    var body: some View {
        let free = (overview.connected ?? []).filter { $0.tier == "free" }
        let vaults = overview.vaults ?? []
        let syncing = vaults.filter { $0.from?.sync == true }
        Section {
            if let note { ResultLabel(text: note.text, ok: note.ok) }
            if free.isEmpty || vaults.isEmpty {
                Text(free.isEmpty ? tr("No connected vault that fills at once.") : tr("No vault yet")).foregroundStyle(.secondary)
            } else {
                Picker(tr("From"), selection: $from) { ForEach(free) { c in Text("\(c.name) (\(c.manager))").tag(c.slug) } } // i18n-ignore
                Picker(tr("Into"), selection: $to) { ForEach(vaults) { v in Text(v.name).tag(v.slug) } }
                Toggle(tr("Keep in sync"), isOn: $sync).tint(Palette.live)
                Button { Task { await copy() } } label: { Text(tr("Copy")).shimmer(busy) }
                    .disabled(busy || from.isEmpty || to.isEmpty)
            }
            ForEach(syncing) { v in
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("\(v.name) ← \(free.first { $0.slug == v.from?.vault }?.name ?? v.from?.vault ?? "")").font(.subheadline) // i18n-ignore
                        if let e = v.from?.error { Text(e).font(.caption).foregroundStyle(.red) } else if let at = v.from?.at {
                            Text(tr("last copied {when}", ["when": Date(timeIntervalSince1970: at / 1000).formatted(Date.FormatStyle(date: .abbreviated, time: .shortened).locale(L10n.shared.locale))])).font(.caption).foregroundStyle(.secondary)
                        }
                    }
                    Spacer()
                    Button(tr("Stop syncing")) { Task { await stop(v.slug) } }.font(.caption.weight(.semibold)).buttonStyle(.borderless)
                }
            }
        } header: { Text(tr(SettingsTree.Passwords.copyIn)) } footer: {
            Text(tr("Reads every login of a connected vault that fills at once and stores it in one of your vaults. Kept in sync: copied again every 6 hours. Vaults that ask you each time cannot be read by the server: export them from the app and import the file."))
        }
        .onAppear {
            if from.isEmpty { from = free.first?.slug ?? "" }
            if to.isEmpty { to = vaults.first?.slug ?? "" }
        }
    }

    private func copy() async {
        guard let api = store.api else { return }
        busy = true
        defer { busy = false }
        do {
            let r = try await api.passwordCopy(from: from, to: to, sync: sync)
            note = (true, r.failed > 0 ? tr("Copied: {added} new, {updated} updated, {failed} could not be read.", ["added": r.added, "updated": r.updated, "failed": r.failed]) : tr("Copied: {added} new, {updated} updated.", ["added": r.added, "updated": r.updated]))
            await reload()
        } catch { note = (false, error.localizedDescription) }
    }

    private func stop(_ slug: String) async {
        guard let api = store.api else { return }
        do {
            try await api.passwordStopSync(slug)
            await reload()
        } catch { note = (false, error.localizedDescription) }
    }
}
