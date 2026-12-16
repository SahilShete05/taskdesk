import AuthenticationServices
import Combine
import CryptoKit
import LocalAuthentication
import Security
import SwiftUI

/// Settings › Passwords and keys, in the spec's blocks (SettingsTree.Passwords, web/settings.cases.json): the Passwords
/// switch (a server's own vaults, FeatureSwitch) and the row to Keys (SecretsView, a page inside this one), Your vaults (Taskdesk's own, PasswordSettings.swift), Your devices
/// (with the paired computer's Website logins row, ComputerLogins.swift), Copy a connected vault in, the connected password managers and
/// connecting one (website logins, WebLogins.swift), and at the end the phone's own SMS codes and Fill in other apps
/// (FillOtherApps.swift: Taskdesk as the phone's AutoFill provider). A connector at "Asks you"
/// asks for each task's access on Settings › Connectors (LoginsView, ConnectorGrantSections below).
struct VaultView: View {
    @EnvironmentObject var store: Store
    @Environment(\.scenePhase) private var scenePhase
    @State private var page: VaultPage?
    /// Website logins from 1Password (WebLogins.swift), when the server has them.
    @State private var logins: WebLoginsPage?
    /// The paired computer (the Mac part of /api/vault), for Your devices › Website logins.
    @State private var mac: VaultMac?
    /// The vaults as the web lists them, the devices and the connected managers (GET /api/passwords); nil: not loaded,
    /// or a server before the phone could read it.
    @State private var overview: PwOverview?
    /// Taskdesk's own vaults, opened with this phone's sealed copy of their keys.
    @StateObject private var vaults = PwSession()
    @State private var error: String?
    /// A load is under way: the 3-second poll skips its turn instead of piling up requests behind a slow one.
    @State private var loading = false
    /// Reload only while this page is on screen: under a vault (pushed from here) the 3 s reload kept re-drawing
    /// the navigation stack the person was tapping in.
    @State private var onScreen = false
    /// Keys that need you (GET /api/secrets/needs), shown on the Keys row.
    @State private var keysNeed = 0
    private var isDemo: Bool { store.pairing?.isDemo == true }

    var body: some View {
        List {
            if let error {
                Section { Text(error).foregroundStyle(.red).font(.subheadline) }
            }
            // The spec's top block: the Passwords switch (a server's own vaults) and the row to Keys, a page inside
            // Passwords and keys on every app (web/settings.cases.json `parent`). Keys shows before the rest has loaded.
            Section {
                if page != nil, Host.isServer, !isDemo { FeatureSwitch(id: "passwords") }
                if !isDemo {
                    NavigationLink { SecretsView() } label: {
                        LabeledContent {
                            if keysNeed > 0 { Badge(tr("{n} need you", ["n": keysNeed]), tone: .bad, size: .sm) }
                        } label: {
                            Text(tr(SettingsTree.entry("secrets").key))
                            Text(tr("Keys for programs and connectors"))
                        }
                    }
                }
            }
            if let page {
                OwnVaultsSection(s: vaults, overview: overview, reload: { await loadVaults() })
                let available = overview?.available == true
                let computerLogins = mac.map(ComputerLoginsRows.shows) == true
                if available || computerLogins {
                    PwDevicesSection(overview: available ? overview : nil, mac: computerLogins ? mac : nil, logins: logins, reload: { await load(quiet: true) })
                }
                if let o = overview, o.available {
                    PwCopyInSection(overview: o, reload: { await loadVaults() })
                }
                if let logins { WebLoginsSections(page: logins, reload: { await load(quiet: true) }) }
                SMSSections(requests: page.sms ?? [], reload: { await load(quiet: true) })
                if vaults.page != nil { FillOtherAppsSection() }
            } else if error == nil {
                Section { SkeletonRows(count: 4, leading: .icon, trailing: .chevron) }
            }
        }
        .navigationTitle(tr(SettingsTree.entry("passwords").key))
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await load(); await loadVaults() }
        // Reads again every 3 s while the page is open: a loop in .task (ends with the page), not a Timer.publish kept in
        // the view, which started over each time the parent drew it again.
        .task {
            if !isDemo, let api = store.api { keysNeed = (try? await api.secretsNeeds()) ?? 0 }
            async let vaultsLoaded: Void = loadVaults()
            await load()
            await vaultsLoaded
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(3))
                if onScreen && !loading { await load(quiet: true) }
            }
        }
        .onAppear { onScreen = true; vaults.appeared() }
        .onDisappear { onScreen = false; vaults.disappeared() }
        .onChange(of: scenePhase) { _, p in if p == .background { vaults.lock() } }
    }

    private func load(quiet: Bool = false) async {
        guard let api = store.api else { return }
        loading = true
        defer { loading = false }
        do {
            let data = try await api.send("/api/vault", timeout: 20)
            page = try JSONDecoder().decode(VaultPage.self, from: data)
            logins = (try? JSONDecoder().decode(LoginsEnvelope.self, from: data))?.logins
            mac = (try? JSONDecoder().decode(MacGuardPage.self, from: data))?.mac
            if let logins { ItemVaults.learn(logins) }
            error = nil
        } catch { if !quiet { self.error = error.localizedDescription } }
    }

    /// The person's own vaults: this phone's copies (PwSession) and the web's list (devices, connected managers).
    private func loadVaults() async {
        await vaults.load(store.api)
        if let api = store.api { overview = try? await api.passwordsOverview() }
    }
}

/// Settings › Connectors, the phone's own blocks at the end (server/vault.ts): a task asks for a connector at "Asks you";
/// "Approve" with {biometry} lets that task use it. Every tool call is listed, and "End now" stops it at once. `middle`:
/// the block between Account access now and Earlier (Connectors that ask you, LoginsView).
struct ConnectorGrantSections<Middle: View>: View {
    @EnvironmentObject var store: Store
    let page: VaultPage
    let reload: () async -> Void
    @ViewBuilder let middle: Middle
    @State private var busy: String?
    @State private var note: (ok: Bool, text: String)?
    private typealias C = SettingsTree.Connectors

    var body: some View {
        if let note {
            Section { ResultLabel(text: note.text, ok: note.ok) }
        }
        let open = page.grants.filter { $0.state == "pending" }
        if !open.isEmpty {
            Section(tr(C.asksForAccess)) {
                ForEach(open) { g in requestRow(g) }
            }
            // A task's "Approve with Face ID" (ApprovalsCard): a protected-account request starts here at once.
            .task(id: open.map(\.id).joined(separator: ",")) {
                if let id = Push.shared.approveNow, let g = open.first(where: { $0.id == id }), busy == nil {
                    Push.shared.approveNow = nil
                    await approve(g)
                }
            }
        }
        let active = page.grants.filter { $0.state == "active" }
        if !active.isEmpty {
            Section(tr(C.accessNow)) {
                ForEach(active) { g in activeRow(g) }
            }
        }
        middle
        // Earlier accesses on a page of their own (EarlierAccessView; Android: EarlierAccessScreen): the list grew long here.
        let past = page.grants.filter { $0.state != "pending" && $0.state != "active" }
        if !past.isEmpty {
            Section(tr(C.earlier)) {
                NavigationLink {
                    EarlierAccessView(grants: past, page: page)
                } label: {
                    LabeledContent { Text("\(past.count)") } label: { Label(tr(C.earlierAccesses), systemImage: "clock.arrow.circlepath") } // i18n-ignore: a count
                }
            }
        }
    }

    // MARK: - Rows

    private func requestRow(_ g: VaultGrant) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(page.name(g.account)).font(.subheadline.weight(.semibold))
                Spacer()
                Text(g.mode == "write" ? tr("READ AND WRITE") : tr("read only")).font(.caption2.weight(.bold)).foregroundStyle(g.mode == "write" ? Color.red : Color.secondary)
            }
            Text(g.reason).font(.body)
            Text("\(g.taskTitle) · \(g.minutes) min").font(.caption).foregroundStyle(.secondary) // i18n-ignore
            HStack {
                Button {
                    Task { await approve(g) }
                } label: {
                    Label(tr("Approve"), systemImage: "faceid").frame(maxWidth: .infinity)
                }
                .buttonStyle(InkButtonStyle())
                .shimmer(busy == g.id)
                Button(tr("Deny"), role: .destructive) { Task { await act(g, "deny") } }.buttonStyle(.bordered)
            }
            .disabled(busy != nil)
        }
        .padding(.vertical, 4)
    }

    private func activeRow(_ g: VaultGrant) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(page.name(g.account)).font(.subheadline.weight(.semibold))
                if g.mode == "write" { Text(tr("WRITE")).font(.caption2.weight(.bold)).foregroundStyle(.red) }
                Spacer()
                if let until = g.until { Text(Date(timeIntervalSince1970: until / 1000), style: .timer).font(.caption.monospacedDigit()).foregroundStyle(.secondary) }
            }
            Text("\(g.taskTitle): \(g.reason)").font(.caption).foregroundStyle(.secondary)
            calls(g)
            Button(tr("End now"), role: .destructive) { Task { await act(g, "end") } }.buttonStyle(.bordered)
        }
        .padding(.vertical, 4)
    }

    @ViewBuilder private func calls(_ g: VaultGrant) -> some View { GrantCalls(grant: g) }

    // MARK: - Actions

    /// Face ID reads the sign-in; it mints an access token at the provider (ApproveActions.connector).
    private func approve(_ g: VaultGrant) async {
        guard let api = store.api else { return }
        busy = g.id
        defer { busy = nil }
        guard let n = await ApproveActions.connector(api: api, g, page) else { return }
        Haptics.decided(ok: n.ok)
        note = n
        await reload()
    }

    private func act(_ g: VaultGrant, _ action: String) async {
        guard let api = store.api else { return }
        do {
            _ = try await api.send("/api/vault/grants/\(g.id)/\(action)", method: "POST", body: [:], timeout: 20)
        } catch { note = (false, error.localizedDescription) }
        await reload()
    }
}

/// The calls of one access, newest first (the active rows above and EarlierAccessView).
struct GrantCalls: View {
    let grant: VaultGrant
    var body: some View {
        let g = grant
        if g.calls.isEmpty {
            Text(tr("No calls yet")).font(.caption).foregroundStyle(.secondary)
        } else {
            ForEach(Array(g.calls.suffix(30).reversed().enumerated()), id: \.offset) { _, c in
                HStack(alignment: .top) {
                    Text(Date(timeIntervalSince1970: c.at / 1000), style: .time).font(.caption2.monospacedDigit()).foregroundStyle(.secondary)
                    Text(c.tool).font(.caption2.monospaced()).lineLimit(2)
                    Spacer()
                    Text(c.status).font(.caption2).foregroundStyle(c.status == "ok" ? Color.secondary : Color.red)
                }
            }
        }
    }
}

/// Settings › Connectors › Earlier accesses: every access that ended, was denied or not answered, newest first;
/// a tap shows its calls.
struct EarlierAccessView: View {
    let grants: [VaultGrant]
    let page: VaultPage

    var body: some View {
        List {
            Section {
                ForEach(grants) { g in
                    DisclosureGroup {
                        GrantCalls(grant: g)
                    } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("\(page.name(g.account)) · \(stateText(g))").font(.subheadline) // i18n-ignore: its parts go through tr()
                            Text("\(g.taskTitle): \(g.reason)").font(.caption).foregroundStyle(.secondary).lineLimit(2) // i18n-ignore: from the server
                        }
                    }
                }
            }
        }
        .navigationTitle(tr("Earlier accesses"))
        .navigationBarTitleDisplayMode(.inline)
    }

    private func stateText(_ g: VaultGrant) -> String {
        switch g.state {
        case "denied": return tr("denied")
        case "expired": return tr("not answered")
        default: return g.calls.isEmpty ? tr("ended, nothing used") : tr("ended · {n} calls", ["n": g.calls.count])
        }
    }
}

// MARK: - Data

struct VaultProvider: Codable, Identifiable {
    var id: String
    var name: String
    var clientId: String
    /// Sent by the server, never used: the app's own endpoints are in VaultOAuth.endpoints.
    var authorizeUrl: String?
    var tokenUrl: String?
    var redirectUri: String
    var signInScope: String
    var accessScope: [String: String]
    var signIn: [String: String]?
    var access: [String: String]?
    var authorizeExtra: [String: String]
}

struct VaultAccount: Codable, Identifiable {
    var id: String
    var provider: String
    var email: String
    var connector: String?
    var write: Bool?
    /// Level "Never for agents" (set in Settings › Connectors): no task gets it.
    var off: Bool?
    /// "connector": a connector at "Asks you" whose key or sign-in stays on the server; approving needs no sign-in here.
    var kind: String?
    var isServerConnector: Bool { kind == "connector" }
}

struct VaultCall: Codable {
    var at: Double
    var tool: String
    var status: String

    /// Lenient: an older server sends a path and an HTTP status number; one odd call never breaks the whole screen.
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        at = (try? c.decode(Double.self, forKey: .at)) ?? 0
        tool = (try? c.decode(String.self, forKey: .tool)) ?? (try? c.decode(String.self, forKey: .path)) ?? "?"
        if let s = try? c.decode(String.self, forKey: .status) { status = s }
        else if let n = try? c.decode(Int.self, forKey: .status) { status = (200 ..< 300).contains(n) ? "ok" : "error" }
        else { status = "ok" }
    }
    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(at, forKey: .at)
        try c.encode(tool, forKey: .tool)
        try c.encode(status, forKey: .status)
    }
    private enum Keys: String, CodingKey { case at, tool, path, status }
}

struct VaultGrant: Codable, Identifiable {
    var id: String
    var taskId: String
    var taskTitle: String
    var account: String
    var reason: String
    var minutes: Int
    var mode: String?
    var state: String
    var until: Double?
    var calls: [VaultCall]
}

struct VaultPage: Codable {
    var providers: [VaultProvider]
    var accounts: [VaultAccount]
    var grants: [VaultGrant]
    var mac: VaultMac?
    /// SMS code requests (SMSCodes.swift); nil from a Taskdesk before them.
    var sms: [SMSRequest]?
    func name(_ account: String) -> String { accounts.first { $0.id == account }.map { $0.connector ?? $0.email } ?? tr("Removed connector") }
}


// MARK: - OAuth

enum VaultOAuth {
    struct Token: Decodable {
        var access_token: String?
        var refresh_token: String?
        var expires_in: Int?
        var scope: String?
        var id_token: String?
        var error: String?
        var error_description: String?
        /// The address from the ID token (email, else Microsoft's preferred_username).
        var email: String? {
            guard let id_token else { return nil }
            let parts = id_token.split(separator: ".")
            guard parts.count > 1 else { return nil }
            var b = String(parts[1]).replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
            while b.count % 4 != 0 { b += "=" }
            guard let d = Data(base64Encoded: b), let o = try? JSONSerialization.jsonObject(with: d) as? [String: Any] else { return nil }
            return (o["email"] as? String) ?? (o["preferred_username"] as? String)
        }
    }

    /// The providers' own endpoints, fixed in the app: the server only names the provider, never where the code or the
    /// refresh token goes.
    static let ENDPOINTS: [String: (authorize: String, token: String)] = [
        "microsoft": ("https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize", "https://login.microsoftonline.com/consumers/oauth2/v2.0/token"),
        "google": ("https://accounts.google.com/o/oauth2/v2/auth", "https://oauth2.googleapis.com/token"),
    ]
    static func endpoints(_ id: String) throws -> (authorize: String, token: String) {
        guard let e = ENDPOINTS[id] else { throw APIError.http(0, tr("Unknown provider {id}.", ["id": id])) }
        return e
    }

    /// What a read approval may hold: the app's own read scopes (server/vault.ts SCOPES.read), plus the sign-in's
    /// identity scopes in the provider's answer.
    private static let READ: [String: [String]] = [
        "google": ["gmail", "drive", "calendar", "documents", "spreadsheets", "presentations", "contacts", "tasks"].map { "https://www.googleapis.com/auth/\($0).readonly" },
        "microsoft": ["Mail.Read", "Files.Read", "Calendars.Read", "Contacts.Read", "Tasks.Read", "Notes.Read", "User.Read"].map { "https://graph.microsoft.com/\($0)" },
    ]
    private static let IDENTITY: Set<String> = ["openid", "email", "profile", "offline_access", "https://www.googleapis.com/auth/userinfo.email", "https://www.googleapis.com/auth/userinfo.profile"]
    static func readScopes(_ id: String) throws -> [String] {
        guard let r = READ[id] else { throw APIError.http(0, tr("Unknown provider {id}.", ["id": id])) }
        return r
    }
    private static func norm(_ s: String) -> String {
        let l = s.lowercased()
        return l.hasPrefix("https://graph.microsoft.com/") ? String(l.dropFirst("https://graph.microsoft.com/".count)) : l
    }
    /// The token's scopes (the provider's answer) are all read scopes; an answer without scopes counts as more.
    /// Why a read-only sign-in or approval got more: the account once gave this app writing (another phone, an earlier
    /// connector with writing), and the provider puts every scope the account granted into each token.
    static func moreThanRead(_ p: VaultProvider) -> String {
        let name = p.name.components(separatedBy: " (").first ?? p.name
        let where_ = p.id == "microsoft" ? " (" + tr("account.live.com/consent/Manage, or myapps.microsoft.com for a work account") + ")" : p.id == "google" ? " (myaccount.google.com/connections)" : ""
        return tr("{name} gave more than read access: this account once allowed Taskdesk to write (an earlier connection with writing, maybe on another phone), and {name} now puts that into every sign-in. Nothing was sent. Add it with writing, or first remove Taskdesk's access in your {name} account{where} and add it again.", ["name": name, "where": where_])
    }
    static func onlyReads(_ id: String, _ granted: String?) -> Bool {
        guard let read = READ[id], let granted else { return false }
        let ok = Set((read + IDENTITY).map(norm))
        let got = granted.split(separator: " ").map(String.init).filter { !$0.isEmpty }
        return !got.isEmpty && got.allSatisfy { ok.contains(norm($0)) }
    }

    static func verifier() -> String {
        var bytes = [UInt8](repeating: 0, count: 32)
        _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        return b64url(Data(bytes))
    }

    static func challenge(_ verifier: String) -> String { b64url(Data(SHA256.hash(data: Data(verifier.utf8)))) }

    private static func b64url(_ d: Data) -> String {
        d.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    /// One call to the provider's token endpoint (form encoded, no secret: a public client).
    static func token(_ p: VaultProvider, _ fields: [String: String]) async throws -> Token {
        var r = URLRequest(url: URL(string: try endpoints(p.id).token)!)
        r.httpMethod = "POST"
        r.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "content-type")
        var all = fields
        all["client_id"] = p.clientId
        let safe = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
        let enc = { (v: String) in v.addingPercentEncoding(withAllowedCharacters: safe) ?? v }
        r.httpBody = all.filter { !$0.value.isEmpty }.map { "\(enc($0.key))=\(enc($0.value))" }.joined(separator: "&").data(using: .utf8)
        let (data, _) = try await URLSession.shared.data(for: r)
        let t = try JSONDecoder().decode(Token.self, from: data)
        if let e = t.error { throw APIError.http(0, t.error_description ?? e) }
        return t
    }
}

// MARK: - Keychain

/// The refresh tokens: this device only, never in a backup or iCloud, and readable only after Face ID (or the passcode).
enum VaultKeychain {
    enum Failure: LocalizedError {
        case cancelled, missing, status(OSStatus)
        var errorDescription: String? {
            switch self {
            case .cancelled: return tr("Cancelled.")
            case .missing: return tr("The sign-in is not on this phone. Remove the account and add it again.")
            case let .status(s): return tr("Keychain error {status}.", ["status": s])
            }
        }
    }

    private static let service = KeychainNames.vault
    private static func key(_ a: VaultAccount) -> String { "\(a.provider):\(a.email)" }

    static func save(_ token: String, for a: VaultAccount) throws {
        delete(a)
        var err: Unmanaged<CFError>?
        guard let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, .userPresence, &err) else { throw Failure.status(-1) }
        let q: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key(a),
            kSecAttrAccessControl as String: access,
            kSecValueData as String: Data(token.utf8),
        ]
        let s = SecItemAdd(q as CFDictionary, nil)
        guard s == errSecSuccess else { throw Failure.status(s) }
    }

    static func read(_ a: VaultAccount, reason: String) async throws -> String {
        let ctx = LAContext()
        ctx.localizedReason = reason
        return try await withCheckedThrowingContinuation { cont in
            DispatchQueue.global(qos: .userInitiated).async {
                // The current name first, then the old one (KeychainNames): one Face ID, the same context for both.
                var out: CFTypeRef?
                var s = errSecItemNotFound
                for name in KeychainNames.names(service) where s == errSecItemNotFound {
                    let q: [String: Any] = [
                        kSecClass as String: kSecClassGenericPassword,
                        kSecAttrService as String: name,
                        kSecAttrAccount as String: key(a),
                        kSecReturnData as String: true,
                        kSecUseAuthenticationContext as String: ctx,
                    ]
                    s = SecItemCopyMatching(q as CFDictionary, &out)
                }
                switch s {
                case errSecSuccess:
                    if let d = out as? Data, let t = String(data: d, encoding: .utf8) { cont.resume(returning: t) } else { cont.resume(throwing: Failure.missing) }
                case errSecUserCanceled, errSecAuthFailed: cont.resume(throwing: Failure.cancelled)
                case errSecItemNotFound: cont.resume(throwing: Failure.missing)
                default: cont.resume(throwing: Failure.status(s))
                }
            }
        }
    }

    /// Is there a sign-in for this account (without Face ID: only asks whether the item exists).
    static func has(_ a: VaultAccount) -> Bool {
        let ctx = LAContext()
        ctx.interactionNotAllowed = true
        return KeychainNames.names(service).contains { name in
            let q: [String: Any] = [
                kSecClass as String: kSecClassGenericPassword,
                kSecAttrService as String: name,
                kSecAttrAccount as String: key(a),
                kSecUseAuthenticationContext as String: ctx,
            ]
            let s = SecItemCopyMatching(q as CFDictionary, nil)
            return s == errSecSuccess || s == errSecInteractionNotAllowed
        }
    }

    static func delete(_ a: VaultAccount) {
        KeychainNames.delete(service, account: key(a))
    }
}

extension ConnectorGrantSections where Middle == EmptyView {
    init(page: VaultPage, reload: @escaping () async -> Void) { self.init(page: page, reload: reload, middle: { EmptyView() }) }
}
