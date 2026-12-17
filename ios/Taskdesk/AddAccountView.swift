import SwiftUI

/// One "add a Claude account" sign-in on the server (accounts.ts `SetupView`, the web's `AddFlow`).
struct AddAccountFlow: Codable, Equatable {
    var id: String
    /// starting | url | code-sent | done | failed | cancelled
    var state: String
    var url: String?
    var message: String?

    var running: Bool { state == "starting" || state == "url" || state == "code-sent" }
}

/// Usage › + : add AI accounts and provider keys from the phone, all as equals, as on the web (Team.tsx `AddAccount`, ModelsPage.tsx keys).
/// A Claude account: its email, Claude's sign-in page, the code it shows. Providers with a key (OpenRouter, an API
/// endpoint): the person's own key. On a shared server and on a single computer (`Me.addsAccounts`); an older single
/// computer or a single-user server takes both elsewhere.
struct AddAccountsView: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    /// Something was added: the usage page loads again.
    var onChange: () -> Void = {}
    @State private var providers: [ProviderUsage]?
    @State private var note: String?
    @State private var error: String?
    @State private var addingKind: String?

    private var shared: Bool { store.multiplayer }
    private var adds: Bool { store.addsAccounts }
    private var keyed: [ProviderUsage] { (providers ?? []).filter { $0.kind != "claude" && $0.key != nil && $0.signIn == nil } }
    private var signsIn: [ProviderUsage] { (providers ?? []).filter { $0.signIn != nil && !$0.ready } }
    /// Kinds the phone can add itself: a key and a fixed address (the route's `addsDefault`).
    private var missingKinds: [(kind: String, name: String)] {
        guard let providers else { return [] }
        return [("openrouter", "OpenRouter")].filter { k in !providers.contains { $0.kind == k.kind } }
    }

    /// One thing to add: a Claude account, a provider's key, or a kind not set up yet.
    private enum AddRow: Identifiable {
        case claude
        case key(ProviderUsage)
        case missing(kind: String, name: String)
        var id: String {
            switch self {
            case .claude: return "claude"
            case .key(let p): return "key:\(p.id)"
            case .missing(let kind, _): return "add:\(kind)"
            }
        }
        var name: String {
            switch self {
            case .claude: return "Claude"
            case .key(let p): return p.name
            case .missing(_, let name): return name
            }
        }
    }

    /// All rows in name order, as equals (an add list; the sections of Usage put Claude first, web/vendors.ts).
    private var rows: [AddRow] {
        let all: [AddRow] = [.claude] + keyed.map { .key($0) } + missingKinds.map { .missing(kind: $0.kind, name: $0.name) }
        return all.enumerated().sorted { a, b in
            let c = a.element.name.localizedCompare(b.element.name)
            return c == .orderedSame ? a.offset < b.offset : c == .orderedAscending
        }.map(\.element)
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if let note {
                        Label(note, systemImage: "checkmark.circle").font(.footnote).foregroundStyle(Palette.inkMuted)
                    }
                    if let error {
                        Label(error, systemImage: "exclamationmark.circle").font(.footnote).foregroundStyle(Palette.danger)
                    }
                    if !adds {
                        Text(tr("Here accounts and keys are added on the computer (Settings › AI providers in the desktop app). Update Taskdesk there to add them from the phone too."))
                            .font(.footnote).foregroundStyle(Palette.inkMuted)
                    } else {
                        // Every kind as an equal, in name order (Claude, OpenRouter, the keys added): no special top place.
                        Heading(tr("Accounts and keys"))
                        if providers == nil {
                            VStack(alignment: .leading, spacing: 10) { SkeletonRows(count: 3) }.padding(.top, 12)
                        }
                        ForEach(rows) { row in
                            switch row {
                            case .claude:
                                AddClaudeCard { done in
                                    let email = done.email
                                    note = done.connectors ? tr("{email} added. Your chats now get your claude.ai connectors.", ["email": email])
                                        : shared ? tr("{email} added. Everyone's chats can use it.", ["email": email]) : tr("{email} added. New chats use it now.", ["email": email])
                                    onChange()
                                }
                            case .key(let p):
                                KeyCard(provider: p, shared: shared) { st in
                                    if st.ready { note = tr("{name}: key saved.", ["name": st.name]); error = nil } else { error = "\(st.name): \(st.status)" }
                                    replace(st)
                                    onChange()
                                }
                            case .missing(let kind, let name):
                                Button { addKind(kind) } label: {
                                    HStack {
                                        Image(systemName: "plus.circle").foregroundStyle(Palette.inkMuted)
                                        Text(addingKind == kind ? tr("Adding {name}…", ["name": name]) : tr("Add {name}", ["name": name])).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.ink)
                                        Spacer()
                                    }
                                    .padding(14).raisedCard()
                                }
                                .buttonStyle(PressableStyle()).disabled(addingKind != nil)
                            }
                        }
                        if !signsIn.isEmpty {
                            Text(signsIn.count == 1
                                 ? tr("{names} signs in with an account of its own in a terminal: do that in the desktop app or the browser.", ["names": signsIn.map(\.name).joined(separator: ", ")])
                                 : tr("{names} sign in with an account of their own in a terminal: do that in the desktop app or the browser.", ["names": signsIn.map(\.name).joined(separator: ", ")]))
                                .font(.caption).foregroundStyle(Palette.inkFaint).padding(.top, 4)
                        }
                    }
                }
                .padding(16)
            }
            .background(Palette.bg)
            .task { await load() }
            .navigationTitle(tr("Add account"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button(tr("Done")) { dismiss() } } }
        }
    }

    private func load() async {
        guard adds, let api = store.api else { return }
        do { providers = try await api.providers() } catch { providers = []; self.error = error.localizedDescription }
    }

    private func replace(_ p: ProviderUsage) {
        guard var list = providers else { return }
        if let i = list.firstIndex(where: { $0.id == p.id }) { list[i] = p } else { list.append(p) }
        providers = list
    }

    private func addKind(_ kind: String) {
        guard let api = store.api else { return }
        addingKind = kind
        Task {
            do {
                let p = try await api.addProvider(kind: kind)
                replace(p)
                error = nil
                onChange()
            } catch {
                self.error = error.localizedDescription
            }
            addingKind = nil
        }
    }
}

private struct Heading: View {
    let title: String
    init(_ title: String) { self.title = title }
    var body: some View {
        Text(title).font(.footnote.weight(.semibold)).foregroundStyle(Palette.inkMuted).padding(.horizontal, 4)
    }
}

/// The three steps of the web's AddAccount: email, Claude's sign-in page, the code. `mode`: a new account (its email
/// first), or one already here signed in again or given a full sign-in for the person's claude.ai connectors (both
/// start at once, like the web's `again` and `upgrade`).
struct AddClaudeCard: View {
    /// What the card does.
    enum Mode {
        case add
        /// Sign this account in again.
        case again(id: String, name: String)
        /// A full sign-in that brings the person's claude.ai connectors: their own unshared account becomes the full
        /// login (`alone`), else they get an account of their own with the same email next to it.
        case upgrade(id: String, email: String, name: String, alone: Bool)
    }

    /// The sign-in went through: the account's email and whether it brings the person's claude.ai connectors.
    struct Done {
        var email: String
        var connectors: Bool
    }

    @EnvironmentObject var store: Store
    @Environment(\.openURL) private var openURL
    var mode: Mode = .add
    let onDone: (Done) -> Void
    @State private var email = ""
    /// "Bring my claude.ai connectors" of the add form (a shared server); nil: not touched, then on for everyone but an
    /// admin (the web's AddAccount: an admin's own form starts off).
    @State private var connectorsPick: Bool?
    @State private var code = ""
    @State private var flow: AddAccountFlow?
    @State private var busy = false
    @State private var error: String?
    @State private var poll: Task<Void, Never>?

    private var isEmail: Bool { email.trimmingCharacters(in: .whitespaces).range(of: #"^[^\s@]+@[^\s@]+\.[^\s@]{2,}$"#, options: .regularExpression) != nil }

    private var adding: Bool { if case .add = mode { return true }; return false }
    private var connectors: Bool {
        switch mode {
        case .add: return store.multiplayer && (connectorsPick ?? (store.me?.admin != true))
        case .again: return false
        case .upgrade: return true
        }
    }
    private var heading: String {
        switch mode {
        case .add: return tr("Add a Claude account")
        case .again(_, let name): return tr("Sign {name} in again", ["name": name])
        case .upgrade(_, _, let name, _): return tr("Bring claude.ai connectors to {name}", ["name": name])
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(heading).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.ink)
            if !adding && (flow == nil || flow?.state == "cancelled") {
                if busy { Busy(tr("Getting the sign-in link from Claude…")) }
                else {
                    Button(action: begin) { Pill(text: tr("Try again"), primary: false) }.buttonStyle(PressableStyle())
                }
            } else if flow == nil || flow?.state == "cancelled" {
                TextField(tr("Email of the Claude account"), text: $email)
                    .textContentType(.emailAddress).keyboardType(.emailAddress)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                    .submitLabel(.next).onSubmit(start)
                    .padding(10).overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Palette.line))
                if store.multiplayer {
                    Toggle(isOn: Binding(get: { connectors }, set: { connectorsPick = $0 })) {
                        Text(tr("Bring my claude.ai connectors")).font(.subheadline).foregroundStyle(Palette.ink)
                    }
                    .tint(Palette.ink)
                    Text(tr("A full sign-in of your own account. Your chats then use the connectors you connected on claude.ai (Microsoft 365, Google Drive, …), with no new sign-in and no new admin approval. The account stays yours alone."))
                        .font(.caption).foregroundStyle(Palette.inkFaint).fixedSize(horizontal: false, vertical: true)
                }
                Button(action: start) { Pill(text: busy ? tr("Starting…") : tr("Next##step"), primary: true) }
                    .buttonStyle(PressableStyle()).disabled(busy || !isEmail).shimmer(busy)
            } else if let f = flow {
                switch f.state {
                case "starting", "url" where f.url == nil:
                    Busy(tr("Getting the sign-in link from Claude…"))
                case "url":
                    Step(n: 1, text: tr("Open Claude's sign-in page and allow access with the account you want to add."))
                    Button { if let s = f.url, let u = URL(string: s) { openURL(u) } } label: { Pill(text: tr("Open sign-in page"), primary: true) }
                        .buttonStyle(PressableStyle())
                    Step(n: 2, text: tr("Paste the code it shows:"))
                    TextField(tr("Code from the sign-in page"), text: $code)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                        .submitLabel(.done).onSubmit(sendCode)
                        .padding(10).overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Palette.line))
                    HStack(spacing: 10) {
                        Button(action: sendCode) { Pill(text: busy ? tr("Checking…") : tr("Finish"), primary: true) }
                            .buttonStyle(PressableStyle()).disabled(busy || code.trimmingCharacters(in: .whitespaces).isEmpty).shimmer(busy)
                        Button(action: cancel) { Pill(text: tr("Cancel"), primary: false) }.buttonStyle(PressableStyle())
                    }
                case "code-sent":
                    Busy(tr("Checking the code…"))
                case "failed":
                    Text(f.message?.isEmpty == false ? f.message! : tr("The sign-in did not finish.")).font(.footnote).foregroundStyle(Palette.danger)
                    Button { flow = nil; code = ""; if !adding { begin() } } label: { Pill(text: tr("Try again"), primary: false) }.buttonStyle(PressableStyle())
                default:
                    EmptyView()
                }
            }
            if let error { Text(error).font(.footnote).foregroundStyle(Palette.danger) }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .raisedCard()
        .task { if !adding, flow == nil { begin() } }
        .onDisappear {
            poll?.cancel()
            // Closed halfway: the server's sign-in ends too (as the web's Cancel).
            if let f = flow, f.running, let api = store.api { Task { try? await api.addAccountCancel(f.id) } }
        }
    }

    private func start() {
        guard let api = store.api, isEmail, !busy else { return }
        busy = true
        error = nil
        let value = email.trimmingCharacters(in: .whitespaces)
        let full = connectors
        Task {
            do { apply(try await api.addAccount(email: value, connectors: full)) } catch { self.error = error.localizedDescription }
            busy = false
        }
    }

    /// Again and upgrade start at once with the account (the web's `start({account})` / `start({email, connectors})`).
    private func begin() {
        guard let api = store.api, !busy else { return }
        busy = true
        error = nil
        let m = mode
        Task {
            do {
                switch m {
                case .add: break
                case .again(let id, _): apply(try await api.addAccount(account: id))
                case .upgrade(let id, let mail, _, let alone):
                    if alone { apply(try await api.addAccount(account: id, connectors: true)) }
                    else { apply(try await api.addAccount(email: mail, connectors: true)) }
                }
            } catch { self.error = error.localizedDescription }
            busy = false
        }
    }

    private func sendCode() {
        let value = code.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let api = store.api, let f = flow, !value.isEmpty, !busy else { return }
        busy = true
        error = nil
        Task {
            do { apply(try await api.addAccountCode(f.id, code: value)); code = "" } catch { self.error = error.localizedDescription }
            busy = false
        }
    }

    private func cancel() {
        poll?.cancel()
        if let f = flow, let api = store.api { Task { try? await api.addAccountCancel(f.id) } }
        flow = nil
        code = ""
    }

    /// The flow runs on the server: ask for its state until it has the link, then until the code went through.
    private func apply(_ f: AddAccountFlow) {
        withAnimation(.snappy) { flow = f }
        if f.state == "done" {
            var added = email.trimmingCharacters(in: .whitespaces).lowercased()
            if case .upgrade(_, let mail, _, _) = mode { added = mail.lowercased() }
            let full = connectors
            flow = nil
            email = ""
            onDone(Done(email: added, connectors: full))
            return
        }
        poll?.cancel()
        guard f.state == "starting" || f.state == "code-sent" || (f.state == "url" && f.url == nil) else { return }
        poll = Task {
            try? await Task.sleep(nanoseconds: 800_000_000)
            guard !Task.isCancelled, let api = store.api else { return }
            do { apply(try await api.addAccountStatus(f.id)) } catch { self.error = error.localizedDescription }
        }
    }
}

/// A provider that takes a key: its state and a field for the person's own key.
private struct KeyCard: View {
    @EnvironmentObject var store: Store
    let provider: ProviderUsage
    var shared = true
    let onSaved: (ProviderUsage) -> Void
    @State private var value = ""
    @State private var open = false
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(provider.name).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.ink)
                    if let email = provider.email { Text(email).font(.caption).textSelection(.enabled) }
                    Text(provider.ready ? tr("Key set") : provider.status).font(.caption).foregroundStyle(provider.ready ? Palette.inkFaint : Palette.danger)
                }
                Spacer()
                if !open {
                    Button { open = true } label: { Pill(text: provider.ready ? tr("Replace key") : tr("Add key"), primary: !provider.ready) }
                        .buttonStyle(PressableStyle())
                }
            }
            if open {
                SecureField(tr("Paste the {name} key", ["name": provider.name]), text: $value)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                    .submitLabel(.done).onSubmit(save)
                    .padding(10).overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Palette.line))
                HStack(spacing: 10) {
                    Button(action: save) { Pill(text: busy ? tr("Checking…") : tr("Save"), primary: true) }
                        .buttonStyle(PressableStyle()).disabled(busy || value.trimmingCharacters(in: .whitespaces).isEmpty).shimmer(busy)
                    Button { open = false; value = "" } label: { Pill(text: tr("Cancel"), primary: false) }.buttonStyle(PressableStyle())
                }
                Text(shared ? tr("Your own key, kept on the server for your chats only and never shown again.") : tr("Kept on the computer for your chats and never shown again.")).font(.caption).foregroundStyle(Palette.inkFaint)
            }
            if let error { Text(error).font(.footnote).foregroundStyle(Palette.danger) }
        }
        .padding(14)
        .raisedCard()
    }

    private func save() {
        let v = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let api = store.api, !v.isEmpty, !busy else { return }
        busy = true
        error = nil
        Task {
            do {
                let st = try await api.setProviderKey(provider.id, value: v)
                value = ""
                open = false
                onSaved(st)
            } catch {
                self.error = error.localizedDescription
            }
            busy = false
        }
    }
}

private struct Step: View {
    let n: Int
    let text: String
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Count(n, size: .step).firstLineCentered(.footnote)
            Text(text).font(.footnote).foregroundStyle(Palette.ink).fixedSize(horizontal: false, vertical: true)
        }
    }
}

private struct Busy: View {
    let text: String
    init(_ text: String) { self.text = text }
    var body: some View {
        ShimmerText(text, font: .footnote)
    }
}

private struct Pill: View {
    let text: String
    let primary: Bool
    var body: some View {
        Text(text).font(.subheadline.weight(.semibold))
            .padding(.horizontal, 14).frame(height: 34)
            .background(primary ? Palette.ink : Color.clear, in: Capsule())
            .overlay(Capsule().strokeBorder(primary ? Color.clear : Palette.line, lineWidth: 1))
            .foregroundStyle(primary ? Palette.onInk : Palette.ink)
    }
}
