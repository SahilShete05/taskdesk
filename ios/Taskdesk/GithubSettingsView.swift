import SwiftUI
import UIKit

/// `GET`/`POST /api/github/app` (server/github.ts `GithubApp`): the GitHub App the person's GitHub sign-in goes through.
struct GithubAppState: Decodable, Equatable {
    var slug: String
    var clientId: String
    var own: Bool
    var installUrl: String
    var signedIn: Bool?
    /// After a change: the sign-in belonged to the other app and is gone.
    var signedOut: Bool?
}

/// The check of a GitHub App's slug and client ID before it goes out, the same rule and words as kit/lib/githubapp.mjs
/// `appProblem` (the web's GithubSettings and the server use that one; the server checks again).
enum GithubAppRule {
    private static func matches(_ s: String, _ pattern: String) -> Bool { s.range(of: pattern, options: .regularExpression) != nil }

    /// What is wrong with a slug and a client ID, in the app's language, or nil when both are fine.
    static func problem(slug rawSlug: String, clientId rawId: String) -> String? {
        let slug = rawSlug.trimmingCharacters(in: .whitespacesAndNewlines)
        let id = rawId.trimmingCharacters(in: .whitespacesAndNewlines)
        if slug.isEmpty { return tr("The app's slug is missing (the last part of github.com/apps/<slug>).") }
        if !matches(slug, "^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){0,33}$") { return tr("The slug has only lowercase letters, digits and single dashes, like my-taskdesk-agents (the last part of github.com/apps/<slug>).") }
        if id.isEmpty { return tr("The client ID is missing (the app's settings page on GitHub shows it).") }
        if !matches(id, "^(?:Iv1\\.[0-9a-f]{16}|Iv23[A-Za-z0-9]{16})$") {
            if matches(id, "^(?:Iv1\\.|Iv23)") {
                if id.count < 20 { return tr("That client ID is too short: a GitHub App's has 20 characters. Copy it again from the app's settings page on GitHub.") }
                if id.count > 20 { return tr("That client ID is too long: a GitHub App's has 20 characters. Copy it again from the app's settings page on GitHub.") }
                return tr("That client ID has a character a GitHub App's does not have. Copy it again from the app's settings page on GitHub.")
            }
            return tr("That is not a GitHub App client ID: it starts with Iv1. or Iv23 (the app's settings page on GitHub shows it; not the app ID number).")
        }
        return nil
    }
}

extension API {
    func githubAppState() async throws -> GithubAppState {
        try JSONDecoder().decode(GithubAppState.self, from: await send("/api/github/app"))
    }

    /// The person's own app (`nil`: back to Taskdesk Agents); another app signs them out of GitHub (`signedOut`).
    func setGithubApp(slug: String, clientId: String) async throws -> GithubAppState {
        try JSONDecoder().decode(GithubAppState.self, from: await send("/api/github/app", method: "POST", body: ["slug": slug, "clientId": clientId]))
    }

    func resetGithubApp() async throws -> GithubAppState {
        try JSONDecoder().decode(GithubAppState.self, from: await send("/api/github/app", method: "POST", body: ["reset": true]))
    }

    /// Signs the person out of GitHub (gh and the app's token); the route refuses agents.
    func githubLogout() async throws {
        _ = try await send("/api/github/logout", method: "POST", body: [:])
    }
}

/// Settings › GitHub (the web's `connector-github`, web/GithubSettings.tsx): the one GitHub sign-in of the person's
/// agents (git, gh and the github connector), the GitHub App it goes through and the repositories it reaches, and
/// under Use your own GitHub App a self-hoster's own app. The sign-in is GitHub's device code (the code here, GitHub's
/// page in the browser); Pick repositories opens GitHub's install page through the app's link handler (Settings › App ›
/// Open links in: the default browser or Safari in the app).
struct GithubSettingsView: View {
    @EnvironmentObject var store: Store
    @Environment(\.openURL) private var openURL
    private typealias G = SettingsTree.Github

    @State private var app: GithubAppState?
    /// The login (`gh auth status` through the setup checklist): nil while it loads, "" when not signed in.
    @State private var login: String?
    @State private var slug = ""
    @State private var clientId = ""
    @State private var error: String?
    @State private var note: (ok: Bool, text: String)?
    @State private var busy = false
    @State private var leaving = false
    @State private var signedOut = false
    @State private var confirmSignOut = false
    @State private var code: (id: String, state: GithubDeviceLogin?)?
    @State private var poll: Task<Void, Never>?
    @State private var copied = false

    static let docs = "https://github.com/taskdeskdev/taskdesk/blob/master/docs/github-app.md"

    private var typed: (slug: String, clientId: String) {
        (slug.trimmingCharacters(in: .whitespacesAndNewlines), clientId.trimmingCharacters(in: .whitespacesAndNewlines))
    }
    private var unchanged: Bool { app.map { $0.own && typed.slug == $0.slug && typed.clientId == $0.clientId } ?? false }

    var body: some View {
        Form {
            Section {
                Text(tr("One sign-in for your agents: git, gh and the github connector reach only the repositories you pick."))
                    .font(.footnote).foregroundStyle(.secondary)
            }
            if signedOut {
                Section {
                    Label(tr("The old GitHub sign-in belonged to the other app and is gone. Sign in again."), systemImage: "exclamationmark.triangle")
                        .foregroundStyle(.orange)
                    Button(tr("Sign in to GitHub")) { Task { await signIn() } }.disabled(code != nil || store.offline)
                }
            }
            if let c = code { codeSection(c.state) }
            Section {
                LabeledContent(tr(G.signedIn)) {
                    if login == nil {
                        ShimmerMark()
                    } else if let l = login, !l.isEmpty {
                        HStack(spacing: 10) {
                            Text(tr("Signed in as {login}", ["login": l])).foregroundStyle(.secondary).lineLimit(1)
                            Button(tr("Sign out")) { confirmSignOut = true }
                                .buttonStyle(.borderless).disabled(leaving || store.offline)
                        }
                    } else {
                        Button(tr("Sign in to GitHub")) { Task { await signIn() } }
                            .buttonStyle(InkButtonStyle(small: true)).disabled(code != nil || store.offline)
                    }
                }
                LabeledContent(tr(G.app)) {
                    if let app {
                        Text(app.own ? tr("{slug} (your own)", ["slug": app.slug]) : "Taskdesk Agents").foregroundStyle(.secondary) // i18n-ignore: the app's name
                    } else {
                        ShimmerMark()
                    }
                }
                LabeledContent(tr(G.repositories)) {
                    Button(tr("Pick repositories")) {
                        if let s = app?.installUrl, let u = URL(string: s), u.scheme == "https" { openURL(u) }
                    }
                    .buttonStyle(.borderless).disabled(app == nil)
                }
            } footer: {
                Text(note?.text ?? tr("The app your GitHub sign-in goes through. Its token reaches only the repositories you install it on."))
                    .foregroundStyle(note.map { $0.ok ? Color.secondary : Color.red } ?? Color.secondary)
            }
            Section {
                LabeledContent(tr(G.ownApp)) {
                    Button(tr("How to set one up")) { if let u = URL(string: Self.docs) { openURL(u) } }.buttonStyle(.borderless)
                }
                LabeledContent(tr(G.slug)) {
                    TextField("my-taskdesk-agents", text: $slug) // i18n-ignore: an example slug
                        .multilineTextAlignment(.trailing).font(.body.monospaced())
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                }
                LabeledContent(tr(G.clientId)) {
                    TextField("Iv23li…", text: $clientId) // i18n-ignore: an example client ID
                        .multilineTextAlignment(.trailing).font(.body.monospaced())
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                        .submitLabel(.done)
                        .onSubmit { if !unchanged { Task { await save(own: true) } } }
                }
                Button(busy ? tr("Saving…") : tr("Use this app")) { Task { await save(own: true) } }
                    .disabled(busy || unchanged || typed.slug.isEmpty || typed.clientId.isEmpty || store.offline)
                if app?.own == true {
                    LabeledContent(tr(G.backToDefault)) {
                        Button(tr("Use Taskdesk Agents")) { Task { await save(own: false) } }
                            .buttonStyle(.borderless).disabled(busy || store.offline)
                    }
                }
            } header: {
                Text(tr(G.useOwn))
            } footer: {
                if let error {
                    Text(error).foregroundStyle(.red)
                } else {
                    Text(tr("For a server you run yourself: register a GitHub App of your own with device flow on (no secret needed) and the same permissions as Taskdesk Agents. Whoever owns an app can see where it is installed, so with Taskdesk Agents the Taskdesk team can; with your own app nobody else can. Changing the app signs you out of GitHub. Bug reports as GitHub issues need Taskdesk Agents; with your own app, send them privately."))
                }
            }
        }
        .navigationTitle(tr(SettingsTree.entry("connector-github").key))
        .navigationBarTitleDisplayMode(.inline)
        .confirmationDialog(tr("Sign out of GitHub?"), isPresented: $confirmSignOut, titleVisibility: .visible) {
            Button(tr("Sign out"), role: .destructive) { Task { await signOut() } }
        } message: { Text(tr("Your agents lose GitHub until you sign in again.")) }
        // Read again every 5 s while the page shows (the web's page does the same): a sign-in on another device shows.
        .task {
            while !Task.isCancelled {
                await load()
                try? await Task.sleep(nanoseconds: 5_000_000_000)
            }
        }
        .onDisappear { poll?.cancel() }
    }

    /// The sign-in's one-time code (a copy line) and GitHub's device page, until it ends (as in Connectors).
    @ViewBuilder private func codeSection(_ s: GithubDeviceLogin?) -> some View {
        Section {
            if let s, let c = s.code {
                Text(tr("Type this code on GitHub:")).font(.footnote).foregroundStyle(.secondary)
                HStack(spacing: 10) {
                    Text(c).font(.body.monospaced().weight(.semibold)).textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Button {
                        UIPasteboard.general.string = c
                        copied = true
                    } label: { Label(copied ? tr("Copied") : tr("Copy"), systemImage: copied ? "checkmark" : "doc.on.doc") }
                        .buttonStyle(.borderless)
                }
                if let u = URL(string: s.url.isEmpty ? "https://github.com/login/device" : s.url), u.scheme == "https" {
                    Button(tr("Open github.com/login/device")) { openURL(u) }.buttonStyle(InkButtonStyle(small: true))
                }
                Text(tr("Finish signing in on GitHub. Taskdesk continues automatically.")).font(.footnote).foregroundStyle(Palette.inkMuted)
            } else {
                ShimmerText(tr("Starting…"), font: .footnote)
            }
        }
    }

    private func load() async {
        guard let api = store.api else { return }
        if let a = try? await api.githubAppState() {
            if a.own {
                if slug.isEmpty { slug = a.slug }
                if clientId.isEmpty { clientId = a.clientId }
            }
            app = a
        }
        if let items = try? await api.setupItems() {
            let gh = items.items.first { $0.id == "github" }
            login = gh?.state == "done" ? (gh?.detail?.isEmpty == false ? gh!.detail! : tr("Signed in")) : ""
        }
    }

    private func save(own: Bool) async {
        guard let api = store.api, !busy else { return }
        if own, let bad = GithubAppRule.problem(slug: typed.slug, clientId: typed.clientId) { error = bad; return }
        error = nil
        busy = true
        defer { busy = false }
        do {
            let r = try await (own ? api.setGithubApp(slug: typed.slug, clientId: typed.clientId) : api.resetGithubApp())
            app = r
            if !own { slug = ""; clientId = "" }
            signedOut = r.signedOut == true
            if signedOut { login = "" }
            note = (true, r.own ? tr("Uses your GitHub App {slug} now", ["slug": r.slug]) : tr("Uses Taskdesk Agents now"))
        } catch { self.error = error.localizedDescription }
    }

    private func signOut() async {
        guard let api = store.api else { return }
        leaving = true
        defer { leaving = false }
        do {
            try await api.githubLogout()
            login = ""
            signedOut = false
            note = (true, tr("Signed out of GitHub"))
            await load()
        } catch { note = (false, error.localizedDescription) }
    }

    /// GitHub by device code (the same calls as Connectors and the first start).
    private func signIn() async {
        guard let api = store.api, code == nil else { return }
        do {
            let id = try await api.githubLogin()
            copied = false
            code = (id, nil)
            poll?.cancel()
            poll = Task { await pollSignIn(api, id) }
        } catch { note = (false, "GitHub: \(error.localizedDescription)") } // i18n-ignore: a name
    }

    /// The sign-in's state every 2 s until it ends; five failed reads in a row (it is gone) end it too.
    private func pollSignIn(_ api: API, _ id: String) async {
        var misses = 0
        while !Task.isCancelled {
            let s = try? await api.githubLoginState(id)
            misses = s == nil ? misses + 1 : 0
            if let s, !s.done {
                code = (id, s)
            } else if s != nil || misses >= 5 {
                note = s?.ok == true ? (true, tr("GitHub is connected")) : (false, tr("The sign-in did not finish. Try again."))
                if s?.ok == true { signedOut = false }
                code = nil
                await load()
                return
            }
            try? await Task.sleep(nanoseconds: 2_000_000_000)
        }
    }
}
