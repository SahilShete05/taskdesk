import SwiftUI
import UIKit

// MARK: - Models (GET /api/providers/catalog, GET /api/providers/<id>/login/<terminalId>)

struct CatalogEntry: Codable, Equatable, Identifiable {
    var kind: String
    var agent: String?
    var label: String
    var hint: String
    var vendor: String?
    var docs: String?
    var installed: Bool?
    var install: String?
    var multi: Bool
    var account: Bool?

    var id: String { kind == "acp" ? "acp:\(agent ?? "")" : kind } // i18n-ignore: an id
}

struct ProviderStub: Codable, Equatable, Identifiable {
    var id: String
    var kind: String
    var name: String
    var agent: String?
}

struct ProviderCatalog: Codable, Equatable {
    var entries: [CatalogEntry]
    var existing: [ProviderStub]
    var admin: Bool
    var canEdit: Bool
    var server: Bool
    var shared: Bool
}

/// Terminal-less sign-in state for Codex and Antigravity (server/providersignin.ts).
struct ProviderSignInState: Codable, Equatable {
    var url: String?
    var code: String?
    var pasteCode: Bool
    var verify: Bool?
    var done: Bool
    var ok: Bool
    var error: String?
}

// MARK: - Pure Wizard Rules (web/providerwizard.ts)

enum ProviderWizard {
    enum Step: String, CaseIterable, Equatable {
        case provider, identity, config, signin

        var label: String {
            switch self {
            case .provider: return tr("Provider")
            case .identity: return tr("Account email")
            case .config: return tr("Settings")
            case .signin: return tr("Sign in")
            }
        }
    }

    enum FieldType: Equatable { case url, keyName, list, select }

    struct FieldOption: Equatable {
        var value: String
        var label: String
    }

    struct Field: Equatable, Identifiable {
        var id: String
        var label: String
        var type: FieldType
        var placeholder: String = ""
        var optional: Bool = false
        var initial: String? = nil
        var hint: String? = nil
        var options: [FieldOption] = []
        var showIfField: String? = nil
        var showIfValue: String? = nil
    }

    static let mainKinds: [String] = ["claude", "codex", "antigravity", "openrouter", "ollama", "lmstudio", "anthropic"] // i18n-ignore: kind ids

    static func followsSignIn(_ kind: String) -> Bool {
        kind == "codex" || kind == "antigravity"
    }

    static func visibleEntries(_ entries: [CatalogEntry], more: Bool, query: String) -> [CatalogEntry] {
        if !SearchMatch.terms(query).isEmpty {
            return SearchMatch.rank(entries, query) { [$0.label, $0.hint, $0.vendor, $0.agent ?? $0.kind] }
        }
        return entries.filter { more || mainKinds.contains($0.kind) }
    }

    static func moreCount(_ entries: [CatalogEntry]) -> Int {
        entries.filter { !mainKinds.contains($0.kind) }.count
    }

    static func fieldsOf(_ kind: String) -> [Field] {
        func models(_ placeholder: String, local: Bool = false) -> Field {
            Field(
                id: "models", // i18n-ignore: field id
                label: tr("Favourite models"),
                type: .list,
                placeholder: placeholder,
                optional: true,
                hint: local ? tr("Installed models show by themselves.") : tr("You can also type any id in the model picker.")
            )
        }
        switch kind {
        case "openrouter":
            return [models("qwen/qwen3-coder moonshotai/kimi-k2")] // i18n-ignore: model ids
        case "ollama":
            return [
                Field(id: "baseUrl", label: tr("Address"), type: .url, placeholder: "http://127.0.0.1:11434", initial: "http://127.0.0.1:11434"), // i18n-ignore: url
                models("qwen3:8b", local: true), // i18n-ignore: model id
            ]
        case "lmstudio":
            return [
                Field(id: "baseUrl", label: tr("Address"), type: .url, placeholder: "http://127.0.0.1:1234", initial: "http://127.0.0.1:1234"), // i18n-ignore: url
                models("qwen/qwen3-8b", local: true), // i18n-ignore: model id
            ]
        case "anthropic":
            return [
                Field(id: "baseUrl", label: tr("Address"), type: .url, placeholder: "https://…", hint: tr("An Anthropic-compatible API: a LiteLLM proxy, a gateway, the Anthropic API.")), // i18n-ignore: placeholder
                Field(id: "auth", label: tr("Key"), type: .select, initial: "key", options: [ // i18n-ignore: field id
                    FieldOption(value: "key", label: tr("API key")),
                    FieldOption(value: "none", label: tr("No key (keyless server)")),
                ]),
                Field(id: "key", label: tr("Key name"), type: .keyName, placeholder: "MY_GATEWAY_KEY", optional: true, hint: tr("Empty: a name from the address."), showIfField: "auth", showIfValue: "key"), // i18n-ignore: key placeholder
                models("model-id"), // i18n-ignore: model id
            ]
        default:
            return []
        }
    }

    static func initialValues(_ kind: String) -> [String: String] {
        var out: [String: String] = [:]
        for f in fieldsOf(kind) {
            if let initVal = f.initial { out[f.id] = initVal }
        }
        return out
    }

    static func fieldShown(_ f: Field, values: [String: String]) -> Bool {
        guard let dep = f.showIfField else { return true }
        return (values[dep] ?? "") == (f.showIfValue ?? "")
    }

    private static let localURL = #"^http://(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(/.*)?$"#
    private static let httpsURL = #"^https://[^\s/]+(/\S*)?$"#
    private static let keyNamePattern = #"^[A-Z][A-Z0-9_]{1,63}$"#

    static func fieldProblem(kind: String, field: Field, values: [String: String]) -> String? {
        guard fieldShown(field, values: values) else { return nil }
        let val = (values[field.id] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if val.isEmpty {
            if field.optional { return nil }
            return field.type == .url ? tr("Give the address.") : tr("Fill this in.")
        }
        if field.type == .url {
            let isLocal = val.range(of: localURL, options: .regularExpression) != nil
            let isHttps = val.range(of: httpsURL, options: .regularExpression) != nil
            if (kind == "ollama" || kind == "lmstudio") && !isLocal {
                return tr("Local models need an address on this computer (http://127.0.0.1:port).")
            }
            if !isHttps && !isLocal {
                return tr("Give the address: https://… (or http://127.0.0.1:port for a proxy on this computer).")
            }
        }
        if field.type == .keyName && val.range(of: keyNamePattern, options: .regularExpression) == nil {
            return tr("A key name is upper case: letters, digits and _.")
        }
        return nil
    }

    static func configProblems(kind: String, values: [String: String]) -> [String] {
        fieldsOf(kind).compactMap { fieldProblem(kind: kind, field: $0, values: values) }
    }

    static func stepsOf(_ entry: CatalogEntry) -> [Step] {
        if entry.kind == "claude" { return [.provider, .signin] }
        return [.provider, fieldsOf(entry.kind).isEmpty ? .identity : .config, .signin]
    }

    static func nextStep(_ entry: CatalogEntry, from at: Step) -> Step? {
        let s = stepsOf(entry)
        guard let i = s.firstIndex(of: at), i + 1 < s.count else { return nil }
        return s[i + 1]
    }

    static func prevStep(_ entry: CatalogEntry, from at: Step) -> Step? {
        let s = stepsOf(entry)
        guard let i = s.firstIndex(of: at), i > 0 else { return nil }
        return s[i - 1]
    }

    static func existingOf(_ entry: CatalogEntry, in existing: [ProviderStub]) -> [ProviderStub] {
        existing.filter { p in
            p.kind == entry.kind && (entry.kind != "acp" || p.agent == entry.agent) && p.id != "claude"
        }
    }

    static func reuses(_ entry: CatalogEntry, in existing: [ProviderStub]) -> Bool {
        !entry.multi && entry.kind != "claude" && !existingOf(entry, in: existing).isEmpty
    }

    static func parseModels(_ raw: String) -> [String] {
        raw.split(whereSeparator: { $0.isWhitespace || $0 == "," }).map(String.init).filter { !$0.isEmpty }
    }

    static func addBody(_ entry: CatalogEntry, email: String, values: [String: String]) -> [String: Any] {
        let fields = fieldsOf(entry.kind)
        func has(_ id: String) -> Bool { fields.contains { $0.id == id && fieldShown($0, values: values) } }
        var body: [String: Any] = ["kind": entry.kind]
        if let agent = entry.agent, !agent.isEmpty { body["agent"] = agent }
        let trimmed = email.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmed.isEmpty { body["email"] = trimmed }
        if has("baseUrl") { body["baseUrl"] = (values["baseUrl"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }
        if entry.kind == "anthropic" {
            if values["auth"] == "none" {
                body["keyless"] = true
            } else {
                let k = (values["key"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                if !k.isEmpty { body["key"] = k }
            }
        }
        if has("models") {
            let list = parseModels(values["models"] ?? "")
            if !list.isEmpty { body["models"] = list }
        }
        return body
    }
}

// MARK: - Pure Provider Menu Rules (web/ModelsPage.tsx `providerRow`)

enum ProviderMenu {
    enum Item: Hashable {
        case sharing
        case moveUp(disabled: Bool)
        case moveDown(disabled: Bool)
        case email(current: String?, editable: Bool)
        case preferGrant(id: String, label: String)
        case signIn(label: String)
        case edit
        case key(replace: Bool)
        case remove
        /// An account row: put it first in the person's order (POST /api/providers/<agent>/account-order).
        case useFirst
        /// An account row: sign in one more account of its agent (the add-provider flow with the same kind: codex-N).
        case addAccount
        /// An account row while it is limited or at its cap: check it again now (POST /api/providers/<id>/check).
        case checkAgain
        /// An account row: its usage cap, like a Claude account's (POST /api/providers/<id>/cap); `cap` its text now.
        case cap(String)

        var disabled: Bool {
            switch self {
            case .moveUp(let d), .moveDown(let d): return d
            default: return false
            }
        }

        var isDestructive: Bool {
            if case .remove = self { return true }
            return false
        }
    }

    static func canEdit(_ v: AccountMenu.Viewer) -> Bool {
        !v.multiplayer || v.admin
    }

    static func eligible(_ g: ProviderUsage.AccountGrant, me: String?) -> Bool {
        if let me, g.owner == me { return true }
        if g.sharedWith.contains("*") { return true }
        if let me, g.sharedWith.contains(me) { return true }
        return false
    }

    static func preferOrder(_ p: ProviderUsage, grantId: String, me: String?) -> [String] {
        let granted = Set((p.accountGrants ?? []).filter { eligible($0, me: me) }.map(\.id))
        let others = (p.accountOrder ?? []).filter { $0 != grantId && granted.contains($0) }
        return [grantId] + others
    }

    /// The order that puts `first` (an account id, or on a shared server a grant id) first among the agent's accounts:
    /// then the person's saved order (only ids the server still takes), then the other accounts. One provider per agent.
    static func useFirstOrder(_ agent: ProviderUsage, first: String, me: String?) -> [String] {
        let members = agent.accountList.isEmpty ? [agent] : agent.accountList
        let ids: [String] = agent.accountList.isEmpty ? [] : members.map(\.id)
        let grants = members.flatMap { ($0.accountGrants ?? []).filter { eligible($0, me: me) }.map(\.id) }
        let valid = Set(ids + grants)
        var out = [first]
        for id in (agent.accountOrder ?? []) + ids where id != first && valid.contains(id) && !out.contains(id) { out.append(id) }
        return out
    }

    /// The ⋯ menu of one account row (web ProviderAccounts.tsx; `pos` its place in the person's order among the
    /// agent's `accountRows`): Move up, Move down and Use first (with more than one account), Account email, Sign in /
    /// Sign in again, then what the agent's card had (Add account, Edit, Replace / Enter key), Sharing, Use … first (a
    /// shared server's grants), Remove. There is no card of the agent: every account carries the agent's items.
    static func accountItems(_ a: ProviderUsage, pos: Int, agent: ProviderUsage, viewer v: AccountMenu.Viewer, personName: (String) -> String, adds: Bool = false, inUse: Bool? = nil) -> [Item] {
        let count = agent.accountRows.count
        let base = items(a, vendorSubs: [], viewer: v, personName: personName, order: agent.accountOrder, adds: adds)
        func pick(_ f: (Item) -> Bool) -> [Item] { base.filter(f) }
        var out: [Item] = []
        if count > 1 {
            out.append(.moveUp(disabled: pos == 0))
            out.append(.moveDown(disabled: pos == count - 1))
            if inUse == nil && pos > 0 { out.append(.useFirst) }
        }
        // "Use for new chats" on every ready account but the one in use, like the web (web/inuse.ts).
        if let inUse, a.ready, a.limit() == nil, a.capHit() == nil, !inUse { out.append(.useFirst) }
        out += pick { if case .email = $0 { return true }; return false }
        out += pick { if case .signIn = $0 { return true }; return false }
        out += pick { $0 == .addAccount || $0 == .edit }
        out += pick { if case .key = $0 { return true }; return false }
        out += pick { $0 == .sharing }
        out += pick { if case .preferGrant = $0 { return true }; return false }
        // Like a Claude account: Check again while it is skipped (limited or at its cap), and its usage cap.
        if managesAccount(a, v) {
            if a.ready && (a.limit() != nil || a.capHit() != nil) { out.append(.checkAgain) }
            out.append(.cap(AccountMenu.capText(a.cap)))
        }
        out += pick { $0 == .remove }
        return out
    }

    /// Who may change an account's usage cap and check it again (web ModelsPage.tsx `managesAccount`): on a single
    /// computer always, on a shared server an admin or the person whose sign-in it is (one of its grants is theirs).
    static func managesAccount(_ a: ProviderUsage, _ v: AccountMenu.Viewer) -> Bool {
        !v.multiplayer || v.admin || (a.sharedFrom == nil && (a.accountGrants ?? []).contains { v.me != nil && $0.owner == v.me })
    }

    /// An account row's second line, like a Claude account's: the plan and the usage cap.
    static func accountSub(_ a: ProviderUsage) -> String {
        var parts: [String] = []
        if let p = a.plan, !p.isEmpty { parts.append(p) }
        let c = AccountMenu.capText(a.cap)
        if !c.isEmpty { parts.append(tr("Usage cap ({cap})", ["cap": c])) }
        return parts.joined(separator: " · ")
    }

    static func items(
        _ p: ProviderUsage,
        vendorSubs: [String],
        viewer v: AccountMenu.Viewer,
        personName: (String) -> String,
        order: [String]? = nil,
        adds: Bool = false,
        inUse: Bool? = nil
    ) -> [Item] {
        var out: [Item] = []
        if inUse == false && p.ready && p.limit() == nil && p.capHit() == nil { out.append(.useFirst) }
        let grants = p.accountGrants ?? []
        if v.admin && !grants.isEmpty { out.append(.sharing) }
        if let pos = vendorSubs.firstIndex(of: p.id), vendorSubs.count > 1 {
            out.append(.moveUp(disabled: pos == 0))
            out.append(.moveDown(disabled: pos == vendorSubs.count - 1))
        }
        let emailEditable = p.emailReported != true && p.sharedFrom == nil
        if let mail = p.email, !mail.isEmpty {
            out.append(.email(current: mail, editable: emailEditable))
        } else if emailEditable {
            out.append(.email(current: nil, editable: true))
        }
        if grants.count > 1 {
            let first = (order ?? p.accountOrder)?.first
            for g in grants where eligible(g, me: v.me) && g.id != first {
                let who = g.email.flatMap { $0.isEmpty ? nil : $0 } ?? personName(g.source)
                out.append(.preferGrant(id: g.id, label: who))
            }
        }
        if ProviderWizard.followsSignIn(p.kind) && p.signIn != nil {
            let text = p.ready ? tr("Sign in again") : (p.signIn.map { tr("Sign in with {with}", ["with": $0]) } ?? tr("Sign in"))
            out.append(.signIn(label: text))
        }
        if adds && ProviderUsage.takesAccounts(p.kind) { out.append(.addAccount) }
        if canEdit(v) { out.append(.edit) }
        if p.key != nil {
            out.append(.key(replace: p.ready))
        }
        if canEdit(v) { out.append(.remove) }
        return out
    }

    static func label(_ item: Item) -> String {
        switch item {
        case .sharing: return tr("Sharing")
        case .moveUp: return tr("Move up")
        case .moveDown: return tr("Move down")
        case .email(let current, _):
            if let current, !current.isEmpty { return tr("Account: {email}", ["email": current]) }
            return tr("Account email")
        case .preferGrant(_, let who): return tr("Use {name} first", ["name": who])
        case .signIn(let text): return text
        case .edit: return tr("Edit")
        case .key(let replace): return replace ? tr("Replace key") : tr("Enter key")
        case .remove: return tr("Remove")
        case .useFirst: return tr("Use for new chats")
        case .addAccount: return tr("Add account")
        case .checkAgain: return tr("Check again")
        case .cap(let c): return c.isEmpty ? tr("Usage cap") : tr("Usage cap ({cap})", ["cap": c])
        }
    }

    static func editBody(baseUrl: String, key: String, keyless: Bool, models: String, provider p: ProviderUsage) -> [String: Any] {
        editBody(baseUrl: baseUrl, key: key, keyless: keyless, models: ProviderWizard.parseModels(models), provider: p)
    }

    static func editBody(baseUrl: String, key: String, keyless: Bool, models: [String], provider p: ProviderUsage) -> [String: Any] {
        var body: [String: Any] = [
            "models": models,
        ]
        if p.editableUrl == true {
            body["baseUrl"] = baseUrl.trimmingCharacters(in: .whitespacesAndNewlines)
        }
        if p.kind == "anthropic" {
            body["keyless"] = keyless
            let trimmedKey = key.trimmingCharacters(in: .whitespacesAndNewlines)
            if !keyless && trimmedKey != (p.key ?? "") {
                body["key"] = trimmedKey
            }
        }
        return body
    }
}

/// Pure rules for editing a provider's pinned models (mirrors web/providermodels.ts).
enum ProviderModels {
    struct Option: Identifiable, Equatable {
        let id: String
        let label: String
        let selected: Bool
    }

    private static let customIdChars = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.:/@-")

    static func isValidId(_ raw: String) -> Bool {
        let s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        return !s.isEmpty && s.unicodeScalars.allSatisfy { customIdChars.contains($0) }
    }

    static func label(for id: String, in catalog: [ModelItem]) -> String {
        if let m = catalog.first(where: { $0.id == id }) {
            let n = m.name.trimmingCharacters(in: .whitespacesAndNewlines)
            if !n.isEmpty { return n }
        }
        return id
    }

    static func toggle(_ selected: [String], id: String) -> [String] {
        let trimmed = id.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return selected }
        if selected.contains(trimmed) {
            return selected.filter { $0 != trimmed }
        }
        return selected + [trimmed]
    }

    static func move(_ selected: [String], index: Int, delta: Int) -> [String] {
        let to = index + delta
        guard index >= 0, index < selected.count, to >= 0, to < selected.count else { return selected }
        var next = selected
        next.swapAt(index, to)
        return next
    }

    static func addCustom(_ selected: [String], raw: String) -> [String] {
        let id = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard isValidId(id), !selected.contains(id) else { return selected }
        return selected + [id]
    }

    static func customCandidate(_ query: String, catalog: [ModelItem], selected: [String]) -> String? {
        let raw = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard isValidId(raw), !selected.contains(raw), !catalog.contains(where: { $0.id == raw }) else { return nil }
        return raw
    }

    static func filter(catalog: [ModelItem], selected: [String], query: String, limit: Int = 60) -> [Option] {
        let picked = Set(selected)
        let items = catalog.filter { !$0.id.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        if SearchMatch.terms(query).isEmpty {
            let unselected = items.filter { !picked.contains($0.id) }
            let already = items.filter { picked.contains($0.id) }
            return (unselected + already).prefix(limit).map { Option(id: $0.id, label: $0.name, selected: picked.contains($0.id)) }
        }
        return items.enumerated().compactMap { i, m -> (Option, Int, Int)? in
            guard let s = ModelRows.score(query, [m.name, m.id], fav: picked.contains(m.id)) else { return nil }
            return (Option(id: m.id, label: m.name, selected: picked.contains(m.id)), s, i)
        }
        .sorted { $0.1 != $1.1 ? $0.1 < $1.1 : $0.2 < $1.2 }
        .prefix(limit)
        .map(\.0)
    }
}

// MARK: - ProviderWizardView (Settings › AI providers › + / Add provider)

struct ProviderWizardView: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    var onChange: () -> Void = {}

    @State private var catalog: ProviderCatalog?
    @State private var existing: [ProviderStub] = []
    @State private var step: ProviderWizard.Step = .provider
    @State private var entry: CatalogEntry?
    @State private var query = ""
    @State private var more = false
    @State private var email = ""
    @State private var values: [String: String] = [:]
    @State private var created: ProviderUsage?
    @State private var prov: ProviderUsage?
    @State private var busy = false
    @State private var error: String?
    @State private var note: String?
    @State private var keyInput = ""
    @State private var copiedInstall = false

    private var shown: [CatalogEntry] {
        guard let catalog else { return [] }
        return ProviderWizard.visibleEntries(catalog.entries, more: more, query: query)
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if let note {
                        Label(note, systemImage: "checkmark.circle").font(.footnote).foregroundStyle(Palette.inkMuted)
                    }
                    if let error {
                        Label(error, systemImage: "exclamationmark.circle").font(.footnote).foregroundStyle(Palette.danger)
                    }
                    if !store.addsAccounts {
                        Text(tr("Here accounts and keys are added on the computer (Settings › AI providers in the desktop app). Update Taskdesk there to add them from the phone too."))
                            .font(.footnote).foregroundStyle(Palette.inkMuted)
                    } else if catalog == nil {
                        VStack(alignment: .leading, spacing: 10) { SkeletonRows(count: 4) }.padding(.top, 24)
                    } else {
                        switch step {
                        case .provider: providerStep
                        case .identity: identityStep
                        case .config: configStep
                        case .signin: signInStep
                        }
                    }
                }
                .padding(16)
            }
            .background(Palette.bg)
            .pinnedSearch($query, prompt: tr("Search providers and agents"), shows: step == .provider)
            .task { await loadCatalog() }
            .navigationTitle(tr("Add provider"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    if step == .provider {
                        Button(tr("Close")) { dismiss() }
                    } else {
                        Button(tr("Back")) { goBack() }.disabled(busy)
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    if step == .signin {
                        Button(tr("Done")) { onChange(); dismiss() }
                    }
                }
            }
        }
    }

    @ViewBuilder private var providerStep: some View {
        VStack(spacing: 8) {
            ForEach(shown) { e in
                Button { choose(e) } label: {
                    HStack(alignment: .top, spacing: 10) {
                        VStack(alignment: .leading, spacing: 3) {
                            HStack(spacing: 6) {
                                Text(tr(e.label), highlighting: query).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.ink)
                                if ProviderWizard.reuses(e, in: existing) {
                                    badge(tr("Added"), ok: true)
                                }
                                if e.installed == false {
                                    badge(tr("Not installed"), ok: false)
                                }
                            }
                            if !e.hint.isEmpty {
                                Text(e.hint, highlighting: query).font(.caption).foregroundStyle(Palette.inkMuted).fixedSize(horizontal: false, vertical: true)
                            }
                        }
                        Spacer(minLength: 4)
                        Image(systemName: "chevron.right").font(.caption).foregroundStyle(Palette.inkFaint).padding(.top, 4)
                    }
                    .padding(12).frame(maxWidth: .infinity, alignment: .leading).raisedCard()
                }
                .buttonStyle(PressableStyle())
            }
            if shown.isEmpty && !SearchMatch.terms(query).isEmpty {
                SearchEmptyView(query: query, things: tr("providers and agents")) { query = "" }
            }
        }
        if SearchMatch.terms(query).isEmpty, let catalog, ProviderWizard.moreCount(catalog.entries) > 0 {
            Button { withAnimation(.snappy) { more.toggle() } } label: {
                Text(more ? tr("Show fewer") : tr("Show more ({n})", ["n": ProviderWizard.moreCount(catalog.entries)]))
                    .font(.subheadline.weight(.medium)).foregroundStyle(Palette.ink)
                    .padding(.horizontal, 12).frame(height: 34)
                    .background(Palette.surface, in: Capsule())
                    .overlay(Capsule().strokeBorder(Palette.line))
            }
            .buttonStyle(PressableStyle())
        }
    }

    @ViewBuilder private var identityStep: some View {
        if let entry {
            Text(tr(entry.label)).font(.headline).foregroundStyle(Palette.ink)
            VStack(alignment: .leading, spacing: 6) {
                Text(tr("Account email")).font(.caption.weight(.semibold)).foregroundStyle(Palette.inkMuted)
                TextField(tr("Account email"), text: $email)
                    .keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
                    .padding(10).background(Palette.surface, in: RoundedRectangle(cornerRadius: 8))
                    .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Palette.line))
            }
            let count = ProviderWizard.existingOf(entry, in: existing).count
            Text(entry.multi && count > 0
                 ? (entry.account == true
                    ? tr("You have {n} of these already; this one is another account. Sign in with a different login next: when one account hits its limit, chats go on with the other.", ["n": count])
                    : tr("You have {n} of these already; this one is added next to it.", ["n": count]))
                 : "")
                .font(.caption).foregroundStyle(Palette.inkFaint)
            Button { goForward() } label: {
                wizardPill(busy ? tr("Adding…") : tr("Next##step"), primary: true)
            }
            .buttonStyle(PressableStyle()).disabled(busy)
        }
    }

    @ViewBuilder private var configStep: some View {
        if let entry {
            Text(tr(entry.label)).font(.headline).foregroundStyle(Palette.ink)
            let fields = ProviderWizard.fieldsOf(entry.kind)
            ForEach(fields) { f in
                if ProviderWizard.fieldShown(f, values: values) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(f.label).font(.caption.weight(.semibold)).foregroundStyle(Palette.inkMuted)
                        if f.type == .select {
                            Picker(f.label, selection: Binding(get: { values[f.id] ?? f.initial ?? "" }, set: { values[f.id] = $0 })) {
                                ForEach(f.options, id: \.value) { opt in Text(opt.label).tag(opt.value) }
                            }
                            .pickerStyle(.segmented)
                        } else {
                            TextField(f.placeholder, text: Binding(
                                get: { values[f.id] ?? "" },
                                set: { values[f.id] = f.type == .keyName ? $0.uppercased() : $0 }
                            ))
                            .keyboardType(f.type == .url ? .URL : .default)
                            .textInputAutocapitalization(f.type == .keyName ? .characters : .never)
                            .autocorrectionDisabled()
                            .padding(10).background(Palette.surface, in: RoundedRectangle(cornerRadius: 8))
                            .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Palette.line))
                        }
                        if let hint = f.hint {
                            Text(hint).font(.caption).foregroundStyle(Palette.inkFaint)
                        }
                    }
                }
            }
            Button { goForward() } label: {
                wizardPill(busy ? tr("Adding…") : tr("Next##step"), primary: true)
            }
            .buttonStyle(PressableStyle()).disabled(busy)
        }
    }

    @ViewBuilder private var signInStep: some View {
        if let entry {
            if entry.kind == "claude" {
                AddClaudeCard { done in
                    let email = done.email
                    note = done.connectors
                        ? tr("{email} added. Your chats now get your claude.ai connectors.", ["email": email])
                        : (store.multiplayer ? tr("{email} added. Everyone's chats can use it.", ["email": email]) : tr("{email} added. New chats use it now.", ["email": email]))
                    store.show(note ?? email, undo: nil, reopen: nil)
                    onChange()
                    dismiss()
                }
            } else if let p = prov {
                if ProviderWizard.followsSignIn(p.kind) && p.signIn != nil {
                    ProviderSignInCard(provider: p) { updated in
                        prov = updated
                        store.show(tr("{name} connected.", ["name": updated.email ?? updated.name]), undo: nil, reopen: nil)
                        dismiss()
                        onChange()
                    }
                } else if p.key != nil && p.keyless != true {
                    VStack(alignment: .leading, spacing: 10) {
                        Text(p.name).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.ink)
                        if !p.status.isEmpty {
                            Text(p.status).font(.caption).foregroundStyle(p.ready ? Palette.inkMuted : Palette.danger)
                        }
                        SecureField(tr("Your {name} key", ["name": p.name]), text: $keyInput)
                            .textInputAutocapitalization(.never).autocorrectionDisabled()
                            .padding(10).background(Palette.surface, in: RoundedRectangle(cornerRadius: 8))
                            .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Palette.line))
                        Button { saveKey(p) } label: {
                            wizardPill(busy ? tr("Saving…") : tr("Save key"), primary: true)
                        }
                        .buttonStyle(PressableStyle()).disabled(busy || keyInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                    .padding(14).frame(maxWidth: .infinity, alignment: .leading).raisedCard()
                } else {
                    VStack(alignment: .leading, spacing: 10) {
                        HStack {
                            Text(p.name).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.ink)
                            Spacer()
                            badge(p.ready ? tr("Ready") : tr("Not ready"), ok: p.ready)
                        }
                        if !p.status.isEmpty {
                            Text(p.status).font(.footnote).foregroundStyle(p.ready ? Palette.inkMuted : Palette.danger)
                        }
                        if entry.installed == false, let cmd = entry.install, !cmd.isEmpty {
                            Text(tr("Run this command on the server to install it:")).font(.caption).foregroundStyle(Palette.inkMuted)
                            Text(cmd).font(.caption.monospaced()).foregroundStyle(Palette.ink)
                                .padding(10).frame(maxWidth: .infinity, alignment: .leading)
                                .background(Palette.surfaceStrong, in: RoundedRectangle(cornerRadius: 8))
                                .textSelection(.enabled)
                            Button {
                                UIPasteboard.general.string = cmd
                                copiedInstall = true
                            } label: {
                                wizardPill(copiedInstall ? tr("Copied") : tr("Copy command"), primary: false)
                            }
                            .buttonStyle(PressableStyle())
                        }
                    }
                    .padding(14).frame(maxWidth: .infinity, alignment: .leading).raisedCard()
                }
            } else {
                Skeleton(height: 120, radius: 12).padding(.top, 16)
            }
        }
    }

    private func badge(_ text: String, ok: Bool) -> some View {
        Text(text).font(.caption2.weight(.semibold))
            .padding(.horizontal, 7).frame(minHeight: 18)
            .background(ok ? Palette.surfaceStrong : Palette.dangerSoft, in: Capsule())
            .foregroundStyle(ok ? Palette.inkMuted : Palette.danger)
    }

    private func wizardPill(_ text: String, primary: Bool) -> some View {
        Text(text).font(.subheadline.weight(.semibold))
            .padding(.horizontal, 16).frame(height: 38)
            .background(primary ? Palette.ink : Palette.surface, in: Capsule())
            .overlay(Capsule().strokeBorder(primary ? Color.clear : Palette.line))
            .foregroundStyle(primary ? Palette.onInk : Palette.ink)
    }

    private func loadCatalog() async {
        guard store.addsAccounts, let api = store.api else { return }
        do {
            let c = try await api.providerCatalog()
            catalog = c
            existing = c.existing
        } catch {
            self.error = error.localizedDescription
            catalog = ProviderCatalog(entries: [], existing: [], admin: store.me?.admin == true, canEdit: !store.multiplayer || store.me?.admin == true, server: false, shared: store.multiplayer)
        }
    }

    private func choose(_ e: CatalogEntry) {
        entry = e
        error = nil
        note = nil
        values = ProviderWizard.initialValues(e.kind)
        email = ""
        created = nil
        prov = nil
        keyInput = ""
        copiedInstall = false
        if ProviderWizard.reuses(e, in: existing), let have = ProviderWizard.existingOf(e, in: existing).first {
            step = .signin
            loadExistingStatus(have.id)
        } else {
            step = ProviderWizard.nextStep(e, from: .provider) ?? .signin
        }
    }

    private func loadExistingStatus(_ id: String) {
        guard let api = store.api else { return }
        Task {
            do { prov = try await api.providerStatus(id) } catch { self.error = error.localizedDescription }
        }
    }

    private func goForward() {
        guard !busy, let entry else { return }
        if step == .identity, ["codex", "antigravity"].contains(entry.kind), email.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { error = tr("Fill this in."); return }
        if step == .config {
            let problems = ProviderWizard.configProblems(kind: entry.kind, values: values)
            if let first = problems.first { error = first; return }
        }
        guard let next = ProviderWizard.nextStep(entry, from: step) else { return }
        if next != .signin {
            error = nil
            withAnimation(.snappy) { step = next }
            return
        }
        if entry.kind == "claude" {
            withAnimation(.snappy) { step = .signin }
            return
        }
        guard let api = store.api else { return }
        busy = true
        error = nil
        let body = ProviderWizard.addBody(entry, email: email, values: values)
        Task {
            do {
                let p = try await api.addProvider(body)
                created = p
                prov = p
                if !existing.contains(where: { $0.id == p.id }) {
                    existing.append(ProviderStub(id: p.id, kind: p.kind, name: p.name, agent: p.agent))
                }
                onChange()
                withAnimation(.snappy) { step = .signin }
            } catch {
                self.error = error.localizedDescription
            }
            busy = false
        }
    }

    private func goBack() {
        guard !busy, let entry else { return }
        error = nil
        if step == .signin, let c = created, prov?.ready != true, catalog?.canEdit == true, let api = store.api {
            busy = true
            let removeId = c.id
            Task {
                try? await api.removeProvider(removeId)
                existing.removeAll { $0.id == removeId }
                created = nil
                prov = nil
                onChange()
                busy = false
                withAnimation(.snappy) { step = ProviderWizard.prevStep(entry, from: .signin) ?? .provider }
            }
            return
        }
        if step == .signin, ProviderWizard.reuses(entry, in: existing) {
            withAnimation(.snappy) { step = .provider }
            return
        }
        withAnimation(.snappy) { step = ProviderWizard.prevStep(entry, from: step) ?? .provider }
    }

    private func saveKey(_ p: ProviderUsage) {
        guard let api = store.api, !busy else { return }
        let val = keyInput.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !val.isEmpty else { return }
        busy = true
        error = nil
        Task {
            do {
                let st = try await api.setProviderKey(p.id, value: val)
                prov = st
                keyInput = ""
                if st.ready { store.show(tr("{name}: key saved.", ["name": st.name]), undo: nil, reopen: nil); dismiss() }
                else { error = "\(st.name): \(st.status)" }
                onChange()
            } catch {
                self.error = error.localizedDescription
            }
            busy = false
        }
    }
}

// MARK: - ProviderSignInCard (Codex & Antigravity sign-in without a terminal)

struct ProviderSignInCard: View {
    @EnvironmentObject var store: Store
    @Environment(\.openURL) private var openURL
    let provider: ProviderUsage
    var onDone: (ProviderUsage) -> Void = { _ in }

    @State private var terminalId: String?
    @State private var state: ProviderSignInState?
    @State private var codeInput = ""
    @State private var busy = false
    @State private var sendingCode = false
    @State private var copiedCode = false
    @State private var error: String?
    @State private var poll: Task<Void, Never>?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(provider.signIn.map { tr("{name}: sign in with {with}", ["name": provider.name, "with": $0]) } ?? tr("{name}: sign in", ["name": provider.name]))
                .font(.subheadline.weight(.semibold)).foregroundStyle(Palette.ink)
            if terminalId == nil && !busy {
                Button(action: start) { signInPill(tr("Start sign-in"), primary: true) }.buttonStyle(PressableStyle())
            } else if busy || state == nil || (state?.url == nil && state?.done != true) {
                ShimmerText(tr("Getting the sign-in link…"), font: .footnote)
            } else if let s = state {
                if s.done && s.ok {
                    ShimmerText(tr("Checking…"), font: .footnote)
                } else if s.verify == true {
                    if let url = s.url, let u = URL(string: url) {
                        Button { openURL(u) } label: { signInPill(tr("Open sign-in page"), primary: true) }
                            .buttonStyle(PressableStyle())
                    }
                    Text(tr("Verify your Google account in your browser (Google may ask you to scan a QR code with your phone), then check again."))
                        .font(.caption).foregroundStyle(Palette.inkMuted)
                    Button(action: start) { signInPill(tr("Check again"), primary: false) }.buttonStyle(PressableStyle())
                } else if s.done {
                    Text(s.error?.isEmpty == false ? s.error! : tr("The sign-in did not finish.")).font(.footnote).foregroundStyle(Palette.danger)
                    Button(action: start) { signInPill(tr("Try again"), primary: false) }.buttonStyle(PressableStyle())
                } else {
                    if let url = s.url, let u = URL(string: url) {
                        Button { openURL(u) } label: { signInPill(tr("Open sign-in page"), primary: true) }
                            .buttonStyle(PressableStyle())
                    }
                    if let code = s.code, !code.isEmpty {
                        VStack(alignment: .leading, spacing: 6) {
                            Text(tr("Enter this one-time code on the page:")).font(.caption).foregroundStyle(Palette.inkMuted)
                            HStack(spacing: 10) {
                                Text(code).font(.title3.weight(.semibold).monospaced()).foregroundStyle(Palette.ink).textSelection(.enabled)
                                Button {
                                    UIPasteboard.general.string = code
                                    copiedCode = true
                                } label: {
                                    signInPill(copiedCode ? tr("Copied") : tr("Copy"), primary: false)
                                }
                                .buttonStyle(PressableStyle())
                            }
                        }
                    }
                    if s.pasteCode {
                        Text(tr("Paste the code from the sign-in page:")).font(.caption).foregroundStyle(Palette.inkMuted)
                        TextField(tr("Code from the sign-in page"), text: $codeInput)
                            .textInputAutocapitalization(.never).autocorrectionDisabled()
                            .padding(10).background(Palette.surface, in: RoundedRectangle(cornerRadius: 8))
                            .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Palette.line))
                        Button(action: sendCode) {
                            signInPill(sendingCode ? tr("Checking…") : tr("Finish"), primary: true)
                        }
                        .buttonStyle(PressableStyle()).disabled(sendingCode || codeInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty).shimmer(sendingCode)
                    } else {
                        ShimmerText(tr("Waiting for sign-in to finish…"), font: .caption)
                    }
                }
            }
            if let error { Text(error).font(.footnote).foregroundStyle(Palette.danger) }
        }
        .padding(14).frame(maxWidth: .infinity, alignment: .leading).raisedCard()
        .task { if terminalId == nil { start() } }
        .onDisappear { poll?.cancel() }
    }

    private func signInPill(_ text: String, primary: Bool) -> some View {
        Text(text).font(.subheadline.weight(.semibold))
            .padding(.horizontal, 14).frame(height: 36)
            .background(primary ? Palette.ink : Palette.surface, in: Capsule())
            .overlay(Capsule().strokeBorder(primary ? Color.clear : Palette.line))
            .foregroundStyle(primary ? Palette.onInk : Palette.ink)
    }

    private func start() {
        guard let api = store.api, !busy else { return }
        poll?.cancel()
        busy = true
        error = nil
        state = nil
        copiedCode = false
        Task {
            do {
                let tid = try await api.providerLogin(provider.id)
                terminalId = tid
                busy = false
                schedulePoll(tid)
            } catch {
                self.error = error.localizedDescription
                busy = false
            }
        }
    }

    private func schedulePoll(_ tid: String) {
        poll?.cancel()
        poll = Task {
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 1_000_000_000)
                guard !Task.isCancelled, let api = store.api else { return }
                do {
                    let s = try await api.providerLoginStatus(provider.id, terminalId: tid)
                    await MainActor.run { state = s }
                    if s.done {
                        if s.ok {
                            let updated = try await api.providerStatus(provider.id)
                            guard !Task.isCancelled else { return }
                            guard updated.ready, updated.sharedFrom == nil else {
                                await MainActor.run { terminalId = nil; error = updated.sharedFrom == nil ? updated.status : tr("The sign-in did not finish.") }
                                return
                            }
                            await MainActor.run { onDone(updated) }
                        }
                        return
                    }
                } catch {
                    await MainActor.run { terminalId = nil; self.error = error.localizedDescription }
                    return
                }
            }
        }
    }

    private func sendCode() {
        let trimmed = codeInput.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let api = store.api, let tid = terminalId, !trimmed.isEmpty, !sendingCode else { return }
        sendingCode = true
        error = nil
        Task {
            do {
                try await api.providerLoginCode(provider.id, terminalId: tid, code: trimmed)
                codeInput = ""
            } catch {
                self.error = error.localizedDescription
            }
            sendingCode = false
        }
    }
}
