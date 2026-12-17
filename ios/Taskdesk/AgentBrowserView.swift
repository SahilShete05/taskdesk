import SwiftUI

/// Settings › Agent browser on a server, as the web's (web/AgentBrowser.tsx): the Chrome on the server that agents use
/// for websites. Its live view (the phone's own `LiveBrowserView`), one row that opens Network exit per site (its own page,
/// `BrowserSitesView`, like the web's `browser-sites`: GET/POST /api/browser/routes, server/browsernet.ts; an admin
/// changes it) and the sites whose sign-ins are wiped after each task (GET/POST /api/browser/sensitive,
/// server/sensitive.ts; only who may edit that list changes it), then Your Chrome (the person's own Chrome on the paired
/// computer and the retry there, `YourChromeSection`). A single computer has no server browser (its agents use the
/// computer's own Chrome profile, set up there), so the row shows on a server only.

struct BrowserRoutes: Decodable, Equatable {
    var defaultExit: String
    var exits: [String]
    var sites: [String: String]
}
struct SensitiveSites: Decodable, Equatable {
    var sites: [String]
    var canEditSites: Bool
}
struct HomeIpStatus: Decodable, Equatable {
    struct Provider: Decodable, Equatable {
        var name: String
        var product: String
        var url: String
    }
    struct Site: Decodable, Equatable, Identifiable {
        var site: String
        var who: String
        var why: String
        var on: Bool
        var id: String { site }
    }
    var set: Bool
    var source: String?
    var host: String?
    var always: Bool
    var canEdit: Bool
    var provider: Provider
    var sites: [Site]
    var ip: String?
}

extension API {
    func browserRoutes() async throws -> BrowserRoutes { try JSONDecoder().decode(BrowserRoutes.self, from: await send("/api/browser/routes", timeout: 20)) }
    /// `exit` "default" puts the site back on the default exit.
    func browserRoute(_ site: String, _ exit: String) async throws -> BrowserRoutes {
        try JSONDecoder().decode(BrowserRoutes.self, from: await send("/api/browser/routes", method: "POST", body: ["site": site, "exit": exit], timeout: 20))
    }
    func sensitiveSites() async throws -> SensitiveSites { try JSONDecoder().decode(SensitiveSites.self, from: await send("/api/browser/sensitive", timeout: 20)) }
    func setSensitiveSites(_ sites: [String]) async throws -> SensitiveSites {
        try JSONDecoder().decode(SensitiveSites.self, from: await send("/api/browser/sensitive", method: "POST", body: ["sites": sites], timeout: 20))
    }
    func homeIp() async throws -> HomeIpStatus { try JSONDecoder().decode(HomeIpStatus.self, from: await send("/api/browser/home-ip", timeout: 20)) }
    func setHomeIp(_ body: [String: Any]) async throws -> HomeIpStatus {
        try JSONDecoder().decode(HomeIpStatus.self, from: await send("/api/browser/home-ip", method: "POST", body: body, timeout: 45))
    }
}

enum BrowserSites {
    /// A site as people type it: a host name without scheme, path or "www." (web siteOf). Empty when it is none.
    static func site(_ text: String) -> String {
        var h = text.trimmingCharacters(in: .whitespaces).lowercased()
        h = h.replacingOccurrences(of: "^[a-z]+://", with: "", options: .regularExpression)
        h = h.replacingOccurrences(of: "[/?#].*$", with: "", options: .regularExpression)
        h = h.replacingOccurrences(of: ":\\d+$", with: "", options: .regularExpression)
        h = h.replacingOccurrences(of: "^www\\.", with: "", options: .regularExpression)
        return h.range(of: "^[a-z0-9-]+(\\.[a-z0-9-]+)+$", options: .regularExpression) != nil ? h : ""
    }

    /// An exit's name as people read it (the web's useExitName); `short` in a sentence ("3 sites through Careful").
    static func exitName(_ x: String, short: Bool = false) -> String {
        x == "careful" ? (short ? tr("Careful") : tr("Careful: home internet address, paced like a person")) : x == "default" ? tr("Default") : x // i18n-ignore: ids
    }
}

struct AgentBrowserView: View {
    @EnvironmentObject var store: Store
    @State private var routes: BrowserRoutes?
    @State private var homeIp: HomeIpStatus?
    @State private var sensitive: SensitiveSites?
    @State private var error: String?
    @State private var live = false
    private typealias B = SettingsTree.Browser

    /// One line for the home IP row (the web's status).
    private var homeIpSummary: String {
        guard let homeIp else { return "" }
        if !homeIp.set { return tr("Not set up") }
        if homeIp.always { return tr("On for every site") }
        return tr("On for {n} sites", ["n": homeIp.sites.filter(\.on).count])
    }

    /// One line for the sites page's row: how many sites go out another way, by exit (the web's summary).
    private var summary: String {
        guard let routes else { return "" }
        var counts: [String: Int] = [:]
        for x in routes.sites.values { counts[x, default: 0] += 1 }
        if counts.isEmpty { return tr("Every site uses the default exit") }
        return counts.sorted { $0.key < $1.key }.map { tr("{n} sites through {exit}", ["n": $0.value, "exit": BrowserSites.exitName($0.key, short: true)]) }.joined(separator: " · ")
    }

    /// One line for the sign-out row: how many sites are signed out after each task.
    private var sensitiveSummary: String {
        guard let sensitive else { return "" }
        return sensitive.sites.isEmpty ? tr("No sites yet") : (sensitive.sites.count == 1 ? tr("{n} site", ["n": 1]) : tr("{n} sites", ["n": sensitive.sites.count]))
    }

    var body: some View {
        Form {
            // A single computer has no server browser: only its Taskdesk Chrome shows (the web's Mac-mode page).
            if Host.isServer { serverSections }
            TaskdeskChromeSection()
        }
        .navigationTitle(tr(SettingsTree.entry("browser").key))
        .navigationBarTitleDisplayMode(.inline)
        .task { if Host.isServer { await load() } }
        .refreshable { if Host.isServer { await load() } }
        .fullScreenCover(isPresented: $live) { if let api = store.api { LiveBrowserView(api: api, url: nil) } }
    }

    @ViewBuilder private var serverSections: some View {
            Section {
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(tr(B.liveView))
                        Text(tr("Watch the agents, sign in to a site yourself, paste a key")).font(.caption).foregroundStyle(.secondary)
                    }
                    Spacer()
                    Button(tr("Open")) { live = true }.buttonStyle(InkButtonStyle(small: true))
                }
                NavigationLink {
                    HomeIpView(initial: homeIp) { homeIp = $0 }
                } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(tr(B.homeIp))
                        if homeIp == nil && error == nil { Skeleton(width: 110, height: 11) } else { Text(homeIpSummary).font(.caption).foregroundStyle(.secondary) }
                    }
                }
                NavigationLink {
                    BrowserSitesView(routes: $routes)
                } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(tr(B.exits))
                        if routes == nil && error == nil { Skeleton(width: 140, height: 11) } else { Text(summary).font(.caption).foregroundStyle(.secondary) }
                    }
                }
            } footer: {
                Text(tr("The Chrome on this server that agents use for websites. Sign-ins made there stay for later chats."))
            }
            if let error {
                Section {
                    Text(error).foregroundStyle(.red)
                    Button(tr("Try again")) { Task { await load() } }
                }
            }
            Section {
                NavigationLink {
                    SignOutSitesView(sensitive: $sensitive)
                } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(tr(B.signOut))
                        if sensitive == nil { Skeleton(width: 100, height: 11) } else { Text(sensitiveSummary).font(.caption).foregroundStyle(.secondary) }
                    }
                }
            } footer: {
                Text(tr("Production dashboards and other sensitive sites: their sign-ins are deleted when a chat's turn ends, so no agent stays signed in."))
            }
            YourChromeSection()
    }

    private func load() async {
        guard let api = store.api else { return }
        error = nil
        do { routes = try await api.browserRoutes() } catch { self.error = error.localizedDescription }
        homeIp = try? await api.homeIp()
        sensitive = (try? await api.sensitiveSites()) ?? SensitiveSites(sites: [], canEditSites: false)
    }
}

/// Settings › Agent browser › Home IP (the web's `HomeIpPage`, GET/POST /api/browser/home-ip): a residential proxy as
/// the careful exit. Admin permissions match the server route (`canEdit` for proxy login/removal, `admin` for toggles).
struct HomeIpView: View {
    @EnvironmentObject var store: Store
    @Environment(\.openURL) private var openURL
    var initial: HomeIpStatus? = nil
    var onChange: ((HomeIpStatus) -> Void)? = nil
    @State private var status: HomeIpStatus?
    @State private var error: String?
    @State private var address = ""
    @State private var busy = ""
    private typealias B = SettingsTree.Browser
    private var admin: Bool { !store.multiplayer || store.me?.admin == true }

    var body: some View {
        Form {
            if let error {
                Section {
                    Text(error).foregroundStyle(.red)
                    Button(tr("Try again")) { Task { await load() } }
                }
            }
            if let st = status {
                if !st.set {
                    Section {
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(tr("Recommended provider"))
                                Text("\(st.provider.name) · \(tr(st.provider.product))").font(.caption).foregroundStyle(.secondary) // i18n-ignore: product goes through tr()
                            }
                            Spacer()
                            if let url = URL(string: st.provider.url) {
                                Button(tr("Open {name}", ["name": st.provider.name])) { openURL(url) }
                                    .buttonStyle(.bordered).controlSize(.small)
                            }
                        }
                        if st.canEdit {
                            VStack(alignment: .leading, spacing: 6) {
                                Text(tr("Proxy address")).font(.subheadline)
                                SecureField("http://user:password@host:port", text: $address) // i18n-ignore: format example
                                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                                    .accessibilityLabel(tr("Proxy address"))
                                    .onSubmit { Task { await setUp() } }
                                HStack {
                                    Spacer()
                                    Button(tr("Check and save")) { Task { await setUp() } }
                                        .buttonStyle(InkButtonStyle(small: true))
                                        .disabled(address.trimmingCharacters(in: .whitespaces).isEmpty || !busy.isEmpty || store.offline)
                                }
                            }
                        }
                    } header: { Text(tr("Set up")) } footer: {
                        Text(st.canEdit
                             ? tr("Buy one static residential (ISP) proxy, best in your own country, and paste its address with the login. Taskdesk checks it, then puts the recommended sites on it. The login stays on this server and never shows again.")
                             : tr("Only an admin of this server sets up the home IP."))
                    }
                } else {
                    Section {
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(tr(B.homeIp))
                                Text("\(st.host ?? "") · \(st.source == "server" ? tr("set up by this server's settings") : tr("set up here"))").font(.caption).foregroundStyle(.secondary) // i18n-ignore: source goes through tr()
                            }
                            Spacer()
                            if st.source == "app" && st.canEdit {
                                Button(tr("Remove")) {
                                    Task { _ = await save(["remove": true], key: "remove", done: { _ in tr("Home IP removed: sites use the server's own address again") }) }
                                }
                                .buttonStyle(.bordered).controlSize(.small).disabled(!busy.isEmpty || store.offline)
                            }
                        }
                        Toggle(isOn: Binding(get: { st.always }, set: { v in Task { _ = await save(["always": v], key: "always") } })) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(tr("Every site through the home IP"))
                                Text(tr("Off: only the sites below. On: every site, and the switches below no longer matter.")).font(.caption).foregroundStyle(.secondary)
                            }
                        }
                        .disabled(!admin || !busy.isEmpty || store.offline)
                    }
                    let onCount = st.sites.filter(\.on).count
                    Section {
                        ForEach(st.sites) { x in
                            Toggle(isOn: Binding(get: { x.on }, set: { v in Task { _ = await save(["site": x.site, "on": v], key: x.site) } })) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(x.site)
                                    Text("\(x.who) · \(x.why == "locks" ? tr("may lock accounts signed in from a server") : tr("often blocks servers"))").font(.caption).foregroundStyle(.secondary) // i18n-ignore: reason goes through tr()
                                }
                            }
                            .disabled(!admin || st.always || busy == x.site || store.offline)
                        }
                    } header: {
                        Text("\(tr("Recommended sites")) · \(onCount)/\(st.sites.count)") // i18n-ignore: title goes through tr()
                    } footer: {
                        Text(admin
                             ? tr("A site you turn off goes out the server's own way, and Taskdesk does not warn about it again.")
                             : tr("Only an admin changes this list."))
                    }
                }
            } else if error == nil {
                Section { SkeletonRows(count: 3) }
            }
        }
        .navigationTitle(tr(B.homeIp))
        .navigationBarTitleDisplayMode(.inline)
        .task {
            if status == nil, let initial { status = initial }
            await load()
        }
        .refreshable { await load() }
    }

    private func load() async {
        guard let api = store.api else { return }
        error = nil
        do {
            let st = try await api.homeIp()
            status = st
            onChange?(st)
        } catch {
            self.error = error.localizedDescription
        }
    }

    @discardableResult private func save(_ body: [String: Any], key: String, done: ((HomeIpStatus) -> String)? = nil) async -> Bool {
        guard let api = store.api else { return false }
        busy = key
        defer { busy = "" }
        do {
            let st = try await api.setHomeIp(body)
            status = st
            onChange?(st)
            if let done { store.show(done(st), undo: nil, reopen: nil) }
            return true
        } catch {
            store.show(error.localizedDescription, undo: nil, reopen: nil, icon: "exclamationmark.triangle")
            return false
        }
    }

    private func setUp() async {
        let trimmed = address.trimmingCharacters(in: .whitespaces)
        guard !trimmed.isEmpty else { return }
        if await save(["upstream": trimmed], key: "setup", done: { r in tr("The home IP works: sites now see {ip}", ["ip": r.ip ?? "?"]) }) {
            address = ""
        }
    }
}

/// Settings › Agent browser › Sign out after each task (its own page, like Network exit per site): the sites whose
/// sign-ins are deleted when a task's turn ends; Remove and Add a site only for who may edit the list.
struct SignOutSitesView: View {
    @EnvironmentObject var store: Store
    @Binding var sensitive: SensitiveSites?
    @State private var newSensitive = ""
    @State private var busy = ""
    private typealias B = SettingsTree.Browser

    var body: some View {
        Form {
            Section {
                if let sensitive {
                    if sensitive.sites.isEmpty { Text(tr("No sites yet")).foregroundStyle(.secondary) }
                    ForEach(sensitive.sites, id: \.self) { site in
                        HStack {
                            Text(site)
                            Spacer()
                            if sensitive.canEditSites {
                                Button(tr("Remove")) { Task { await saveSensitive(sensitive.sites.filter { $0 != site }) } }
                                    .buttonStyle(.bordered).controlSize(.small).disabled(busy == "sensitive")
                            }
                        }
                    }
                    if sensitive.canEditSites {
                        VStack(alignment: .leading, spacing: 6) {
                            Text(tr(B.addSite)).font(.subheadline)
                            HStack {
                                TextField("dashboard.example.com", text: $newSensitive) // i18n-ignore: an example address
                                    .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                                    .accessibilityLabel(tr("Site address"))
                                Button(tr("Add")) { Task { await addSensitive() } }.disabled(newSensitive.trimmingCharacters(in: .whitespaces).isEmpty || busy == "sensitive")
                            }
                        }
                    }
                } else {
                    SkeletonRows(count: 2)
                }
            } footer: {
                Text(tr("Production dashboards and other sensitive sites: their sign-ins are deleted when a chat's turn ends, so no agent stays signed in.") + (sensitive.map { $0.canEditSites ? "" : " " + tr("Only an admin changes this list.") } ?? ""))
            }
        }
        .navigationTitle(tr(B.signOut))
        .navigationBarTitleDisplayMode(.inline)
    }

    @discardableResult private func saveSensitive(_ sites: [String]) async -> Bool {
        guard let api = store.api else { return false }
        busy = "sensitive"
        defer { busy = "" }
        do {
            sensitive = try await api.setSensitiveSites(sites)
            return true
        } catch {
            store.show(error.localizedDescription, undo: nil, reopen: nil, icon: "exclamationmark.circle")
            return false
        }
    }

    private func addSensitive() async {
        let site = BrowserSites.site(newSensitive)
        guard !site.isEmpty, let s = sensitive else { store.show(tr("Type a site such as example.com"), undo: nil, reopen: nil, icon: "exclamationmark.circle"); return }
        if s.sites.contains(site) { newSensitive = ""; return }
        if await saveSensitive(s.sites + [site]) { newSensitive = "" }
    }
}

/// Settings › Agent browser › Taskdesk Chrome (web/Browser.tsx `MacBrowserDialog`): a Chrome profile of its own on the
/// person's Mac (server/macbrowser.ts). Open it there, send one site's login to the server, share it with the server's
/// agents. On a server every call runs on the paired Mac over the computer channel (macchannel.ts macBrowserOnMac);
/// paired with a single Mac, on that Mac. Signing in happens in that Chrome on the computer, and the server and SSH
/// addresses are set there too: the section says so.
struct TaskdeskChromeSection: View {
    @EnvironmentObject var store: Store
    @State private var st: MacBrowserInfo?
    @State private var sites: [MacBrowserSites.Site] = []
    @State private var site = ""
    @State private var names: [String]?
    @State private var busy = false
    @State private var note: (ok: Bool, text: String)?
    @State private var opened = false

    private var blocked: String? { sites.first { $0.site == site }?.blocked }

    var body: some View {
        Section {
            Text(tr("A Chrome profile of its own, never your personal one. Sign in there to sites the server browser cannot sign in to (passkeys, fingerprint), then send that one site’s login to the server."))
                .font(.caption).foregroundStyle(.secondary)
            LabeledContent(tr("Server")) {
                Text(st.map { $0.server?.isEmpty == false ? $0.server! : tr("The server the desktop app shows") } ?? "–") // i18n-ignore: a dash
                    .foregroundStyle(.secondary).multilineTextAlignment(.trailing)
            }
            HStack {
                Button(tr(st?.running == true ? "Show the Taskdesk Chrome" : "Open the Taskdesk Chrome")) { Task { await open() } }
                    .buttonStyle(.bordered).disabled(busy || st == nil)
                Spacer()
                if let st { Text(tr(st.running ? "Running" : "Not running")).font(.caption).foregroundStyle(.secondary) }
            }
            if opened {
                Text(tr("It opened on your computer. Sign in to the site there, then send its login from here."))
                    .font(.caption).foregroundStyle(.secondary)
            }
            if st?.running == true {
                TextField(tr("Site to send"), text: $site)
                    .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                    .onChange(of: site) { _, v in Task { await previewSite(v) } }
                if !sites.isEmpty && site.isEmpty {
                    ForEach(sites.prefix(8)) { s in
                        Button { site = s.site } label: {
                            HStack { Text(verbatim: s.site); Spacer(); Text(tr("{n} cookies", ["n": s.cookies])).font(.caption).foregroundStyle(.secondary) }
                        }
                    }
                }
                if let blocked { Text(blocked).font(.caption).foregroundStyle(.red) }
                if let names, blocked == nil, !site.isEmpty {
                    Text((names.isEmpty ? tr("No cookies for this site in the Taskdesk Chrome.") : "\(tr("{n} cookies", ["n": names.count])): \(names.prefix(12).joined(separator: ", "))\(names.count > 12 ? ", …" : "")") + " " + tr("Values are never shown or logged.")) // i18n-ignore: parts go through tr()
                        .font(.caption).foregroundStyle(.secondary)
                }
                Button(tr("Send login to server")) { Task { await sendLogin() } }
                    .buttonStyle(InkButtonStyle())
                    .disabled(busy || site.isEmpty || blocked != nil)
            }
        } header: { Text(tr("Taskdesk Chrome")) } footer: {
            if let note { Text(note.text).foregroundStyle(note.ok ? Color.secondary : Color.red) }
        }
        Section {
            Text(tr("Off by default. While on, agents on the server can use this Taskdesk Chrome on your computer (the computer must stay awake). It ends by itself after 2 hours."))
                .font(.caption).foregroundStyle(.secondary)
            LabeledContent(tr("SSH to the server as")) {
                Text(st?.ssh?.isEmpty == false ? st!.ssh! : tr("Not set")).foregroundStyle(.secondary)
            }
            if st != nil, st?.ssh?.isEmpty != false {
                Text(tr("Set the SSH address in Taskdesk on your computer first: Settings › Agent browser."))
                    .font(.caption).foregroundStyle(.secondary)
            }
            HStack {
                Button(tr(st?.share.on == true ? "Stop sharing" : "Share with the server")) { Task { await share(!(st?.share.on ?? false)) } }
                    .buttonStyle(.bordered)
                    .disabled(busy || st == nil || (st?.share.on != true && st?.ssh?.isEmpty != false))
                Spacer()
                Text(shareText).font(.caption).foregroundStyle(st?.share.error != nil && st?.share.on != true ? Color.red : .secondary)
            }
        } header: { Text(tr("Share with the server’s agents")) }
        .task { await load() }
    }

    private var shareText: String {
        guard let s = st?.share else { return "" }
        if s.on, let until = s.until {
            return tr("On until {time}", ["time": Date(timeIntervalSince1970: until / 1000).formatted(date: .omitted, time: .shortened)])
        }
        return s.error ?? tr("Off")
    }

    private func load() async {
        guard let api = store.api, store.pairing?.isDemo != true else { return }
        do {
            st = try await api.macBrowser()
            if st?.running == true { sites = (try? await api.macBrowserSites())?.sites ?? [] }
        } catch { note = (false, error.localizedDescription) }
    }

    private func previewSite(_ v: String) async {
        names = nil
        let s = v.trimmingCharacters(in: .whitespaces)
        guard !s.isEmpty, let api = store.api else { return }
        try? await Task.sleep(nanoseconds: 300_000_000)
        guard s == site.trimmingCharacters(in: .whitespaces) else { return }
        names = (try? await api.macBrowserPreview(s))?.cookies.map(\.name)
    }

    private func open() async {
        guard let api = store.api else { return }
        busy = true
        defer { busy = false }
        do {
            st = try await api.macBrowserOpen()
            opened = true
            note = nil
            if st?.running == true { sites = (try? await api.macBrowserSites())?.sites ?? [] }
        } catch { note = (false, error.localizedDescription) }
    }

    private func sendLogin() async {
        guard let api = store.api else { return }
        busy = true
        defer { busy = false }
        do {
            let r = try await api.macBrowserSend(site.trimmingCharacters(in: .whitespaces))
            note = (true, tr(r.check?.signedOut == true ? "Sent {n} cookies for {site} to the server, but the site still shows a sign-in page there." : "Sent {n} cookies for {site} to the server.", ["n": r.cookies, "site": r.site]))
        } catch { note = (false, error.localizedDescription) }
    }

    private func share(_ on: Bool) async {
        guard let api = store.api else { return }
        busy = true
        defer { busy = false }
        do {
            st = try await api.macBrowserShare(on)
            note = nil
        } catch {
            note = (false, error.localizedDescription)
            st = try? await api.macBrowser()
        }
    }
}

/// Settings › Agent browser › Your Chrome (web/Mac.tsx `YourChrome`): the Taskdesk extension in the person's own Chrome
/// on the paired computer (its state, Reload and Disconnect while it is connected; connecting it happens on the
/// computer) and Retry failed browser steps on my computer. Only with a paired computer (GET /api/mac).
struct YourChromeSection: View {
    @EnvironmentObject var store: Store
    @State private var mac: MacPage?
    /// GET /api/chromebridge; nil: not read (yet) or the server has none.
    @State private var chrome: ChromeBridgeInfo?
    /// The person's own switch captchaOnComputer (GET /api/settings/personal).
    @State private var personal: PersonalSettings?
    @State private var busy = false
    @State private var note: (ok: Bool, text: String)?
    @State private var confirmDisconnect = false
    /// The connect code made last (Connect), shown until Chrome is connected.
    @State private var offer: ChromeBridgeOffer?
    /// After a Developer install: the folder on the computer and whether Chrome opened there.
    @State private var steps: ChromeBridgeInstall?
    @State private var copied = false
    private typealias B = SettingsTree.Browser

    var body: some View {
        Group {
            if let m = mac, m.paired != nil {
                Section {
                    chromeRow
                    if personal?.captchaOnComputer != nil || personal?.useMac != nil {
                        Toggle(tr(B.retryBrowser), isOn: Binding(get: { personal?.captchaOnComputer ?? true }, set: { on in Task { await setRetry(on) } }))
                            .tint(Palette.live)
                    }
                } header: { Text(tr(B.yourChrome)) } footer: {
                    Text(note?.text ?? tr("Retry: when the server browser hits a captcha, a bot check or anything else that fails there and your computer is online, agents try it on your computer before asking you."))
                        .foregroundStyle(note.map { $0.ok ? Color.secondary : Color.red } ?? Color.secondary)
                }
            }
        }
        .confirmationDialog(tr("Disconnect Chrome"), isPresented: $confirmDisconnect, titleVisibility: .visible) {
            Button(tr("Disconnect Chrome"), role: .destructive) { Task { await disconnectChrome() } }
        } message: { Text(tr("Agents can no longer use your Chrome. Connect it again with Connect.")) }
        .task { await load() }
    }

    /// Your Chrome (web ChromeBridgeRow): its state; while it is not connected Connect (a one-time code to paste into
    /// the extension on the computer) and Developer install on the paired computer; while it is connected Update & reload
    /// extension (on the computer), Reload extension and Disconnect Chrome. Open on my computer is the web's Add to
    /// Chrome: the extension's Chrome Web Store page opens in Chrome on the paired computer, where its own Add to Chrome
    /// installs it. The .zip download stays on the computer's app: it is a file to unpack there (Developer install on
    /// your computer writes the same files from here).
    @ViewBuilder private var chromeRow: some View {
        let connected = chrome?.connected == true
        let online = chrome?.macOnline == true
        VStack(alignment: .leading, spacing: 6) {
            LabeledContent(tr(B.yourChrome)) {
                Text(chromeText).foregroundStyle(connected ? Color.green : .secondary)
            }
            if let c = chrome, c.connected, let claims = c.claims, !claims.isEmpty {
                Text(tr("In use: {list}", ["list": claims.map { c in (c.label ?? c.cid ?? "") + (c.title.map { t in " (\(t))" } ?? "") }.joined(separator: " · ")])) // i18n-ignore
                    .font(.caption).foregroundStyle(.secondary)
            }
            if connected {
                HStack {
                    if online { Button(tr("Update & reload extension")) { Task { await installChrome() } }.buttonStyle(.bordered) }
                    Button(tr("Reload extension")) { Task { await reloadChrome() } }.buttonStyle(.bordered)
                }
                .disabled(busy)
                Button(tr("Disconnect Chrome"), role: .destructive) { confirmDisconnect = true }.buttonStyle(.bordered).disabled(busy)
            } else if let c = chrome {
                Text(tr("Lets agents see and drive your real Chrome tabs in the background through browser_mac (several agents at once, per-tab claims, never steals focus)."))
                    .font(.caption).foregroundStyle(.secondary)
                if !(c.storeUrl ?? "").isEmpty {
                    Button(tr("Open on my computer")) { Task { await openStore() } }
                        .buttonStyle(.bordered)
                        .disabled(busy || c.computer?.online != true)
                    Text(storeLine(c)).font(.caption).foregroundStyle(.secondary)
                }
                HStack {
                    Button(tr("Connect")) { Task { await connectCode() } }.buttonStyle(InkButtonStyle())
                    if online { Button(tr("Developer install on your computer")) { Task { await installChrome() } }.buttonStyle(.bordered) }
                }
                .disabled(busy)
                if let o = offer {
                    Text(tr((chrome?.storeUrl ?? o.storeUrl ?? "").isEmpty
                        ? "Install the Taskdesk extension, click its button in Chrome's toolbar and paste this code (valid 10 minutes, once):"
                        : "Click the Taskdesk button in Chrome's toolbar and paste this code (valid 10 minutes, once):"))
                        .font(.caption)
                    HStack(alignment: .top) {
                        Text(verbatim: o.pasteCode).font(.caption.monospaced()).textSelection(.enabled).lineLimit(3)
                        Spacer(minLength: 4)
                        Button {
                            UIPasteboard.general.string = o.pasteCode
                            copied = true
                            Task { try? await Task.sleep(nanoseconds: 1_800_000_000); copied = false }
                        } label: { Image(systemName: copied ? "checkmark" : "doc.on.doc") } // i18n-ignore: symbol names
                            .buttonStyle(.borderless)
                            .accessibilityLabel(tr(copied ? "Copied" : "Copy connect code"))
                    }
                }
                if let st = steps {
                    Text(tr(st.openedChrome == true
                        ? "Extension ready. In the Chrome window that opened: 1) switch on Developer mode (top right), 2) drag the chrome-extension folder from Finder onto the page (or click Load unpacked)."
                        : "Extension files written. Open chrome://extensions in Chrome, switch on Developer mode (top right), and click Load unpacked on:"))
                        .font(.caption)
                    if st.openedChrome != true, let dir = st.dir { Text(verbatim: dir).font(.caption.monospaced()).textSelection(.enabled) }
                }
            }
        }
        .padding(.vertical, 2)
    }

    /// Where Open on my computer opens the store page, or why it cannot now.
    private func storeLine(_ c: ChromeBridgeInfo) -> String {
        guard let pc = c.computer else { return tr("No computer paired.") }
        guard pc.online else { return tr("{name} is offline.", ["name": pc.name]) }
        return tr("Opens the extension in the Chrome Web Store, in Chrome on {name}. Add to Chrome there installs it.", ["name": pc.name])
    }

    /// Open on my computer (the web's Add to Chrome): the store page opens in Chrome on the paired computer.
    private func openStore() async {
        guard let api = store.api else { return }
        busy = true
        defer { busy = false }
        do {
            let r = try await api.chromeBridgeOpenStore()
            let name = r.computer ?? chrome?.computer?.name ?? ""
            note = (true, r.openedChrome == false
                ? tr("Chrome was not found on {name}. Opened in its default browser.", ["name": name])
                : tr("Opened in Chrome on {name}.", ["name": name]))
        } catch { note = (false, error.localizedDescription) }
        chrome = try? await api.chromeBridge()
    }

    private var chromeText: String {
        guard let c = chrome else { return "–" } // i18n-ignore
        guard c.connected else { return tr("Not connected") }
        var parts = [tr("Connected")]
        if let n = c.tabCount { parts.append(n == 1 ? tr("{n} tab", ["n": n]) : tr("{n} tabs", ["n": n])) }
        if let n = c.claims?.count, n > 0 { parts.append(tr("{n} in use", ["n": n])) }
        return parts.joined(separator: " · ")
    }

    private func load() async {
        guard let api = store.api, store.pairing?.isDemo != true else { return }
        mac = try? await api.mac()
        guard mac?.paired != nil else { return }
        if let p = try? await api.personalSettings() { personal = p }
        chrome = try? await api.chromeBridge()
    }

    private func setRetry(_ on: Bool) async {
        guard let api = store.api else { return }
        do {
            personal = try await api.setPersonal("captchaOnComputer", on)
            note = nil
        } catch { note = (false, error.localizedDescription) }
    }

    private func reloadChrome() async {
        guard let api = store.api else { return }
        busy = true
        defer { busy = false }
        do {
            let ok = try await api.chromeBridgeReload()
            note = (ok, ok ? tr("Reload sent to Chrome.") : tr("Chrome extension is not connected."))
        } catch { note = (false, error.localizedDescription) }
        chrome = try? await api.chromeBridge()
    }

    /// Connect (web `connectCode`): a new one-time code each time; the old one ends.
    private func connectCode() async {
        guard let api = store.api else { return }
        busy = true
        defer { busy = false }
        do {
            offer = try await api.chromeBridgeCode()
            steps = nil
            note = nil
        } catch { note = (false, error.localizedDescription) }
    }

    /// Developer install, or Update & reload while connected (web `install`): the paired computer writes the extension.
    private func installChrome() async {
        guard let api = store.api else { return }
        busy = true
        defer { busy = false }
        do {
            let r = try await api.chromeBridgeInstall()
            if r.reloaded == true {
                note = (true, tr("Extension updated and reloaded in Chrome."))
            } else {
                steps = r
                offer = nil
                note = nil
            }
        } catch { note = (false, error.localizedDescription) }
        chrome = try? await api.chromeBridge()
    }

    private func disconnectChrome() async {
        guard let api = store.api else { return }
        busy = true
        defer { busy = false }
        do {
            try await api.chromeBridgeRotate()
            offer = nil
            steps = nil
            note = (true, tr("Disconnected and rotated the token. Click Connect to link again."))
        } catch { note = (false, error.localizedDescription) }
        chrome = try? await api.chromeBridge()
    }
}

/// Settings › Agent browser › Network exit per site (the web's `browser-sites` page): All other sites, Add a site (an
/// admin), a search once the list is long, then one block per exit with its sites; a swipe puts a site back on the
/// default exit, and where the server has more than one exit of its own a menu moves it to another.
struct BrowserSitesView: View {
    @EnvironmentObject var store: Store
    @Binding var routes: BrowserRoutes?
    @State private var error: String?
    @State private var newSite = ""
    @State private var newExit = "careful" // i18n-ignore: id
    @State private var query = ""
    @State private var busy = ""
    private typealias B = SettingsTree.Browser

    private var admin: Bool { !store.multiplayer || store.me?.admin == true }
    /// The server's exits besides the default.
    private var own: [String] { (routes?.exits ?? []).filter { $0 != "default" } } // i18n-ignore: id

    var body: some View {
        let all = (routes?.sites ?? [:]).sorted { $0.key < $1.key }
        let searching = !SearchMatch.terms(query).isEmpty
        let shown = SearchMatch.filter(all, query) { [$0.key] }
        let exits = Set(all.map(\.value)).sorted { a, b in a == "careful" ? true : b == "careful" ? false : a < b } // i18n-ignore: id
        Form {
            if let error {
                Section {
                    Text(error).foregroundStyle(.red)
                    Button(tr("Try again")) { Task { await load() } }
                }
            }
            Section {
                LabeledContent(tr(B.otherSites)) {
                    Text(routes.map { $0.defaultExit.hasPrefix("direct") ? tr("The server's own internet address") : tr("The server's default proxy") } ?? tr("Loading…")).foregroundStyle(.secondary).multilineTextAlignment(.trailing).shimmer(routes == nil)
                }
                if admin, routes != nil, !own.isEmpty {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(tr(B.addSite)).font(.subheadline)
                        TextField("example.com", text: $newSite) // i18n-ignore: an example address
                            .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                            .accessibilityLabel(tr("Site address"))
                        if own.count > 1 {
                            Picker(tr("Exit"), selection: $newExit) {
                                ForEach(own, id: \.self) { x in Text(BrowserSites.exitName(x)).tag(x) }
                            }
                        }
                        Button(tr("Add")) { Task { await addRoute() } }.disabled(newSite.trimmingCharacters(in: .whitespaces).isEmpty || !busy.isEmpty)
                    }
                }
            } footer: {
                Text(tr("A site with a hard bot check (Cloudflare and similar) works better through the careful exit. Agents may move a site there themselves when they hit a check.") + (admin ? "" : " " + tr("Only an admin changes this list.")))
            }
            ForEach(exits, id: \.self) { exit in
                let sites = shown.filter { $0.value == exit }
                if !sites.isEmpty {
                    Section {
                        ForEach(sites, id: \.key) { site, _ in siteRow(site, exit) }
                    } header: { Text("\(BrowserSites.exitName(exit)) · \(sites.count)") } // i18n-ignore: its parts go through tr()
                }
            }
            if searching && shown.isEmpty {
                Section { SearchEmptyView(query: query, things: tr("sites")) { query = "" } }
            }
        }
        .navigationTitle(tr(B.exits))
        .navigationBarTitleDisplayMode(.inline)
        .pinnedSearch($query, prompt: tr("Search {n} sites", ["n": all.count]), shows: all.count > 12)
        .task { await load() }
        .refreshable { await load() }
    }

    @ViewBuilder private func siteRow(_ site: String, _ exit: String) -> some View {
        if admin {
            HStack {
                if own.count > 1 {
                    Picker(selection: Binding(get: { exit }, set: { x in Task { await route(site, x) } })) {
                        ForEach(own.contains(exit) ? own : own + [exit], id: \.self) { x in Text(BrowserSites.exitName(x)).tag(x) }
                    } label: {
                        Text(site, highlighting: query)
                    }
                    .accessibilityLabel(tr("Exit for {site}", ["site": site]))
                    .disabled(busy == site)
                } else {
                    Text(site, highlighting: query)
                }
            }
            .swipeActions { Button(tr("Remove"), role: .destructive) { Task { await route(site, "default") } } } // i18n-ignore: id
            .contextMenu { Button(tr("Back to the default exit"), systemImage: "arrow.uturn.backward") { Task { await route(site, "default") } } } // i18n-ignore: id
        } else {
            Text(site)
        }
    }

    private func load() async {
        guard let api = store.api else { return }
        error = nil
        do {
            let r = try await api.browserRoutes()
            routes = r
            let mine = r.exits.filter { $0 != "default" } // i18n-ignore: id
            if !mine.contains(newExit) { newExit = mine.contains("careful") ? "careful" : mine.first ?? "" } // i18n-ignore: id
        } catch {
            self.error = error.localizedDescription
        }
    }

    @discardableResult private func route(_ site: String, _ exit: String) async -> Bool {
        guard let api = store.api else { return false }
        busy = site
        defer { busy = "" }
        do {
            routes = try await api.browserRoute(site, exit)
            store.show(exit == "default" ? tr("{site} uses the default exit again", ["site": site]) : tr("{site} goes out through {exit}", ["site": site, "exit": BrowserSites.exitName(exit, short: true)]), undo: nil, reopen: nil)
            return true
        } catch {
            store.show(error.localizedDescription, undo: nil, reopen: nil, icon: "exclamationmark.circle")
            return false
        }
    }

    private func addRoute() async {
        let site = BrowserSites.site(newSite)
        guard !site.isEmpty else { store.show(tr("Type a site such as example.com"), undo: nil, reopen: nil, icon: "exclamationmark.circle"); return }
        if await route(site, newExit) { newSite = "" }
    }
}
