import SwiftUI
import UIKit

/// One Claude account with its usage (GET /api/accounts). A shared server sends all fields; a single-user Mac only
/// the email, plan and usage, so everything else is optional.
struct AccountUsage: Codable, Identifiable {
    var accountId: String?
    var email: String
    var name: String?
    var plan: String?
    var active: Bool?
    var expired: Bool?
    var usage: UsageInfo?
    var limitedUntil: Double?
    /// ok | limited | problem | rejected | no-token
    var state: String?
    var checkedAt: Double?
    var problem: String?
    var mayUse: Bool?
    var hasToken: Bool?
    var rank: Int?
    var tasks: [TaskRef]?
    /// A shared server: who owns it (a person's id or "company") and who shares it ("*" = everyone).
    var owner: String?
    var sharedWith: [String]?
    /// Up to how much of each window its tasks use (percent); then they go on with the next account.
    var cap: Cap?
    /// A full login of its owner: their tasks get their claude.ai connectors (server/claudelogin.ts).
    var connectors: Bool?
    var org: String?
    /// Past its usage cap now (state "capped"): which window and until when (ms; nil: not known).
    var capped: Capped?

    /// `noFiveHour`: the account has only a weekly limit (e.g. Claude Ultra), so there is no 5-hour bar. `extra`:
    /// claude.ai's extra usage, when known.
    struct UsageInfo: Codable { var fiveHour: Window?; var sevenDay: Window?; var at: Double?; var noFiveHour: Bool?; var extra: Extra? }
    struct Window: Codable, Equatable { var pct: Double; var resetsAt: Double? }
    struct TaskRef: Codable { var id: String; var title: String }
    struct Cap: Codable, Equatable { var fiveHour: Int?; var sevenDay: Int? }
    struct Capped: Codable, Equatable { var window: String?; var until: Double? }
    /// Money in minor units (cents) of `currency`; `usedMinor` nil: on, the amount not known.
    struct Extra: Codable, Equatable { var enabled: Bool; var usedMinor: Double?; var limitMinor: Double?; var currency: String? }

    enum CodingKeys: String, CodingKey {
        case accountId = "id", email, name, plan, active, expired, usage, limitedUntil, state, checkedAt, problem, mayUse, hasToken, rank, tasks
        case owner, sharedWith, cap, connectors, org, capped
    }

    var id: String { accountId ?? email }
    /// The card's title: its name, else its email (the web's `name`).
    var displayName: String {
        guard let name, !name.isEmpty else { return email }
        return name
    }
    var title: String {
        guard let name, !name.isEmpty else { return email }
        return email.isEmpty || name == email ? name : "\(name) · \(email)"
    }
    /// The state as a shared server says it; a single-user Mac (no `state`): from the other fields.
    var effectiveState: String {
        if let state { return state }
        if expired == true { return "rejected" }
        if let l = limitedUntil, l > Date().timeIntervalSince1970 * 1000 { return "limited" }
        return "ok"
    }
    /// When the numbers were last checked; a single-user Mac (no `checkedAt`): when the usage was read.
    var checked: Date? { (usage?.at ?? checkedAt).map { Date(timeIntervalSince1970: $0 / 1000) } }
}

/// One non-Claude provider with its usage windows and optional runtime limit (GET /api/providers).
/// Mirrors the web's vendor grouping and limit rules (web/vendors.ts), tested in ProviderUsageTests.swift.
struct ProviderUsage: Codable, Identifiable {
    var runningTasks: Int?
    var checkedAt: Double?
    var id: String
    var kind: String
    var name: String
    /// An ACP provider's agent (its own logo in the model picker).
    var agent: String?
    var email: String?
    /// The subscription the sign-in reports, in words ("ChatGPT Plus"): an account row's subtitle, like a Claude
    /// account's plan. Nil: not known.
    var plan: String?
    var emailReported: Bool?
    var baseUrl: String?
    var keyless: Bool?
    var models: [String]?
    var editableUrl: Bool?
    var loginCommand: String?
    var ready: Bool
    var status: String
    var usage: [UsageWindow]?
    var limitedUntil: Double?
    /// The name of its key (OpenRouter, an API key); nil: it needs none.
    var key: String?
    /// Signs in with an account of its own ("ChatGPT", "Google") instead of a key: done in a terminal, not on the phone.
    var signIn: String?
    /// A shared server: the people's own accounts of this provider and who may use each (an admin's Sharing editor).
    var accountGrants: [AccountGrant]?
    var accountOrder: [String]?
    /// The person uses another person's account of it.
    var sharedFrom: String?
    /// One provider per agent: an agent with more than one account (Codex, Antigravity) carries each account's own
    /// status here, itself first, in the person's order, and their ids. A task's `provider` may name one of these ids.
    var accounts: [ProviderUsage]?
    var accountIds: [String]?
    /// A Codex, Antigravity or plan sign-in's usage cap (whole percents), like a Claude account's.
    var cap: AccountUsage.Cap?
    /// An ACP agent signed in with its plan (Grok Build on SuperGrok or X Premium), signed in or not; nil with an API key.
    var subscription: Bool?

    /// The accounts listed under the agent (two or more); empty: the agent is its one account.
    var accountList: [ProviderUsage] { (accounts ?? []).count > 1 ? accounts ?? [] : [] }

    /// Whether the provider shows as account rows, drawn like the Claude accounts (web ProviderAccounts.tsx
    /// `showsAccounts`): Codex and Antigravity signed in with a subscription, one account or several, and an ACP agent
    /// on its plan (Grok Build with SuperGrok or X Premium, `subscription`). An API key instead of a sign-in keeps its
    /// provider card.
    var showsAccounts: Bool {
        (Self.takesAccounts(kind) && ((accounts ?? []).count > 1 || status.range(of: "API key", options: .caseInsensitive) == nil))
            || (kind == "acp" && subscription == true)
    }

    /// The account rows in the person's order: its accounts, else the provider itself (one sign-in, one row).
    var accountRows: [ProviderUsage] { (accounts ?? []).isEmpty ? [self] : accounts ?? [] }

    /// The account new tasks take ("In use"): the first one in order that is ready, not at a limit and not at its
    /// usage cap.
    func inUseId(now: Double = Date().timeIntervalSince1970 * 1000) -> String? {
        accountRows.first { $0.ready && $0.limit(now: now) == nil && $0.capHit(now: now) == nil }?.id
    }

    /// Whether the account is at its usage cap, like a Claude account (web/provideraccount.ts `capHit`, the server's
    /// fallback.ts overWindowCap): a 5-hour or weekly window at or over its cap whose reset has not passed. `until`:
    /// when it frees up (the latest such reset), nil when unknown. Nil while it has room or has no cap.
    struct CapHit: Equatable { var until: Double? }
    func capHit(now: Double = Date().timeIntervalSince1970 * 1000) -> CapHit? {
        guard let cap, let usage, !usage.isEmpty else { return nil }
        var hit: CapHit?
        for (c, name) in [(cap.fiveHour, "5h"), (cap.sevenDay, "week")] { // i18n-ignore: window ids
            guard let c, c > 0 else { continue }
            for w in usage where w.window == name && w.pct >= Double(c) {
                if let r = w.resetsAt, r <= now { continue }
                if hit == nil || (w.resetsAt ?? .infinity) > (hit?.until ?? .infinity) { hit = CapHit(until: w.resetsAt) }
            }
        }
        return hit
    }

    /// An account row's state badge: the one rule of every account row (AccountRowState).
    static func accountBadge(_ a: ProviderUsage, inUse: Bool, now: Double = Date().timeIntervalSince1970 * 1000,
                             reset: (Double) -> String = { resetText($0) }) -> AccountRowState.Badge {
        AccountRowState.of(a, inUse: inUse, now: now).badge(reset: reset) ?? AccountRowState.Badge(text: tr("Ready"), bad: false, strong: false)
    }


    /// The accounts of other agents (Codex, Antigravity, an ACP agent on its plan) a task's limit row offers next to
    /// the Claude accounts ("Use this account" moves the task there, the task `model` action with the account's id):
    /// every account row that is ready, not limited and not at its cap, except the one the task is on (`current`).
    struct SwitchOption: Identifiable { var agent: ProviderUsage; var account: ProviderUsage; var id: String { account.id } }
    static func switchOptions(_ list: [ProviderUsage], current: String?, now: Double = Date().timeIntervalSince1970 * 1000) -> [SwitchOption] {
        list.filter(\.showsAccounts).flatMap { p in
            p.accountRows.filter { $0.id != current && $0.ready && $0.limit(now: now) == nil && $0.capHit(now: now) == nil }.map { SwitchOption(agent: p, account: $0) }
        }
    }

    /// Agents that take further accounts of their own (codex-2, antigravity-2, …): Add account on their card.
    static func takesAccounts(_ kind: String) -> Bool { kind == "codex" || kind == "antigravity" }

    /// The agent a task's provider belongs to (server/providers.ts baseIdOf): the provider of that id, else the one whose
    /// `accountIds` hold it (`codex-3` → OpenAI Codex). Nil: no such provider here.
    static func agent(of id: String, in list: [ProviderUsage]) -> ProviderUsage? {
        list.first { $0.id == id } ?? list.first { ($0.accountIds ?? []).contains(id) }
    }

    /// The agent's id for a task's provider (`codex-3` → `codex`); the id itself when no provider here claims it.
    static func agentId(of id: String, in list: [ProviderUsage]) -> String { agent(of: id, in: list)?.id ?? id }

    /// One person's own account of a provider (its `source`) and who it is shared with.
    struct AccountGrant: Codable, Equatable, Identifiable {
        var id: String
        var source: String
        var owner: String
        var sharedWith: [String]
        var email: String?
    }

    struct UsageWindow: Codable, Equatable {
        var group: String
        var window: String
        var pct: Double
        var resetsAt: Double?
    }

    struct NamedWindow: Identifiable, Equatable {
        var id: String { label }
        var label: String
        var window: AccountUsage.Window
    }

    struct Group: Identifiable, Equatable {
        var id: String { name }
        var name: String
        var windows: [NamedWindow]
        var limited: Bool
        var limitedUntil: Double?
    }

    struct VendorSection: Identifiable {
        var id: String
        var label: String
        var providers: [ProviderUsage]
        /// Something in it is ready to use now.
        var ready: Bool { providers.contains { $0.ready } }
    }

    struct LimitState: Equatable {
        var resetsAt: Double?
    }

    static func vendorId(for kind: String) -> String {
        switch kind {
        case "antigravity": return "google"
        case "codex": return "openai"
        default: return "open"
        }
    }

    static func windowLabel(_ window: String) -> String {
        switch window {
        case "5h": return tr("5 hours")
        case "day": return tr("Day")
        case "week": return tr("Week")
        case "month": return tr("Month")
        default: return window
        }
    }

    /// Groups the providers other than the Claude accounts (which have a list of their own) by vendor (Google, OpenAI, Open source), preserving order; empty sections omitted.
    static func byVendor(_ list: [ProviderUsage]) -> [VendorSection] {
        let others = list.filter { $0.id != "claude" && $0.kind != "claude" }
        let vendors: [(String, String)] = [("google", "Google"), ("openai", "OpenAI"), ("open", tr("Open source"))]
        return vendors.compactMap { id, label in
            let matches = others.filter { vendorId(for: $0.kind) == id }
            return matches.isEmpty ? nil : VendorSection(id: id, label: label, providers: matches)
        }
    }

    /// Position among the big vendors (web/vendors.ts `VENDOR_FIRST`): Claude, OpenAI, Google, xAI; 4 for the rest.
    static func vendorFirst(_ label: String) -> Int {
        ["claude", "openai", "google", "xai"].firstIndex(of: label.lowercased().filter { !$0.isWhitespace }) ?? 4
    }

    /// The order of the sections (web/vendors.ts `vendorOrder`): Claude always first (ready or not), then sections
    /// with something ready to use, then the rest, each part by name. Empty sections are left out by the caller.
    static func vendorOrder<S>(_ sections: [S], label: (S) -> String, ready: (S) -> Bool) -> [S] {
        func rank(_ s: S) -> Int { label(s) == "Claude" ? 0 : ready(s) ? 1 : 2 }
        return sections.enumerated().sorted { a, b in
            let ra = rank(a.element), rb = rank(b.element)
            if ra != rb { return ra < rb }
            // Claude, OpenAI, Google and Grok (xAI) before the rest (web/vendors.ts `VENDOR_FIRST`).
            let fa = vendorFirst(label(a.element)), fb = vendorFirst(label(b.element))
            if fa != fb { return fa < fb }
            // The same name key as web/vendors.ts `nameKey`: lower case, no spaces ("OpenAI" before "Open source").
            let ka = label(a.element).lowercased().filter { !$0.isWhitespace }, kb = label(b.element).lowercased().filter { !$0.isWhitespace }
            if ka != kb { return ka < kb }
            return a.offset < b.offset
        }.map(\.element)
    }

    /// The text a list shows while no AI provider is set up (web/vendors.ts `NO_PROVIDER`): every provider named, none first.
    static var noProvider: String { tr("No AI provider yet. Add one: Claude, Google Antigravity, OpenAI Codex, OpenRouter, Ollama, LM Studio or any endpoint.") }

    /// The provider's usage grouped by model group (e.g. Antigravity's Gemini vs Claude and GPT), preserving order.
    func groups(now: Double = Date().timeIntervalSince1970 * 1000) -> [Group] {
        guard let usage, !usage.isEmpty else { return [] }
        var order: [String] = []
        var byGroup: [String: [NamedWindow]] = [:]
        for u in usage {
            if byGroup[u.group] == nil {
                order.append(u.group)
                byGroup[u.group] = []
            }
            byGroup[u.group]?.append(NamedWindow(label: Self.windowLabel(u.window), window: AccountUsage.Window(pct: u.pct, resetsAt: u.resetsAt)))
        }
        return order.map { name in
            let wins = byGroup[name] ?? []
            let full = wins.filter { $0.window.pct >= 100 && ($0.window.resetsAt == nil || $0.window.resetsAt! > now) }
            let resets = full.compactMap(\.window.resetsAt).filter { $0 > now }
            return Group(name: name, windows: wins, limited: !full.isEmpty, limitedUntil: resets.max())
        }
    }

    /// Provider-wide limit (runtime LimitBook, or every reported group at 100 %), and when it returns.
    func limit(now: Double = Date().timeIntervalSince1970 * 1000) -> LimitState? {
        if let until = limitedUntil, until > now { return LimitState(resetsAt: until) }
        let g = groups(now: now)
        guard !g.isEmpty, g.allSatisfy(\.limited) else { return nil }
        let resets = g.compactMap(\.limitedUntil).filter { $0 > now }
        return LimitState(resetsAt: resets.count == g.count ? resets.min() : nil)
    }
}

/// Settings › AI providers: every AI provider the person's tasks may use, all as equals (Claude accounts, Google
/// Antigravity, OpenAI Codex, OpenRouter, …): where each stands at its usage limits, when they reset, and whether tasks
/// can use it now. On top, in the spec's order (SettingsTree.Accounts, web/settings.cases.json): Add provider, Preferred
/// AI model (POST /api/use, as the web's ⇧A), Automatic choice prefers (while Automatic is the default) and Priority of
/// usage of subscriptions (web/SubscriptionOrder.tsx; with 2 or more ready subscriptions), the last two saved through
/// /api/settings/personal; at the end Advanced (Compact long chats at, `fullContext`). What the work cost is Settings ›
/// AI cost (UsageReportView).
struct AIModelsView: View {
    @EnvironmentObject var store: Store
    @State private var accounts: [AccountUsage]?
    @State private var providers: [ProviderUsage]?
    @State private var loadingProviders = false
    @State private var error: String?
    @State private var adding = false
    /// GET /api/providers' other parts: the default model (`use`), the subscriptions and their order.
    @State private var use: ModelRows.Pick?
    /// The one account new tasks take (ProvidersPage.inUse); `hasInUse` false on an older server.
    @State private var inUse: ProvidersPage.InUse?
    @State private var hasInUse = false
    @State private var subs: [String] = []
    @State private var fallback: PersonalSettings.Fallback?
    /// Every provider's effective switch mode ("auto": Taskdesk moves a task there by itself, "ask": only after you approve it).
    @State private var switchModes: [String: String] = [:]
    @State private var routeMode: String?
    /// Compact long chats at 1M (true) or 400k (false); nil: not read yet.
    @State private var fullContext: Bool?
    @State private var models: [ModelItem] = []
    @State private var picking = false
    /// A Claude account's ⋯ menu (AccountMenu.swift): the open cap form, the open Sharing editor (an account id, or
    /// "provider:<id>" for a provider's grants), the account asked to be removed, the sign-in sheet.
    @State private var capFor: String?
    @State private var sharingFor: String?
    @State private var emailFor: String?
    @State private var keyFor: String?
    @State private var editFor: String?
    @State private var removing: AccountUsage?
    @State private var removingProvider: ProviderUsage?
    @State private var signIn: SignInSheet?
    @State private var providerSignIn: ProviderUsage?
    @State private var switching = false
    @State private var note: String?
    /// The sections folded on this device (the web's `models-folded`: the same ids, claude, google, openai, open, …).
    @State private var folded: Set<String> = Set(UserDefaults.standard.stringArray(forKey: AIModelsView.foldedKey) ?? [])
    @Environment(\.openURL) private var openURL
    private typealias A = SettingsTree.Accounts
    static let foldedKey = "models-folded" // i18n-ignore: a defaults key

    /// The Claude sign-in of a menu entry (Sign in again, Bring my claude.ai connectors) and the note when it is done.
    private struct SignInSheet: Identifiable {
        var id: String
        var mode: AddClaudeCard.Mode
        var note: (AddClaudeCard.Done) -> String
    }

    private var viewer: AccountMenu.Viewer {
        AccountMenu.Viewer(multiplayer: store.multiplayer, me: store.me?.person, admin: store.me?.admin == true)
    }

    /// The people of a shared server by name (the Sharing editor's owner list and chips).
    private var people: [PersonItem] {
        store.people.values.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
    }

    private func personName(_ id: String) -> String {
        id == "company" ? tr("Company") : (store.personName(id) ?? id)
    }

    /// Automatic's modes (server/modelroute.ts RouteMode), as web/ModelsPage.tsx `ROUTE_MODE_INFO`.
    private static let routeModes: [(id: String, label: String)] = [("economy", "Economy"), ("balanced", "Balanced"), ("quality", "Quality")] // i18n-ignore: translated where shown

    private var isAuto: Bool { use == nil || use?.provider == "auto" || use?.model == "auto" }

    /// The ready subscriptions in the server's order (web/SubscriptionOrder.tsx `readySubscriptions`): Claude by its accounts.
    private var readySubs: [String] {
        subs.filter { id in id == "claude" ? !shown.isEmpty : (providers ?? []).contains { $0.id == id && $0.ready } }
    }

    private var shown: [AccountUsage] {
        (accounts ?? []).filter { $0.mayUse ?? true }.sorted { ($0.rank ?? Int.max) < ($1.rank ?? Int.max) }
    }

    private var vendorSections: [ProviderUsage.VendorSection] {
        ProviderUsage.byVendor(providers ?? [])
    }

    /// One section of the page: the Claude accounts or a vendor of providers, all as equals.
    private enum UsageSection: Identifiable {
        case claude
        case vendor(ProviderUsage.VendorSection)
        var id: String { if case .vendor(let v) = self { return v.id }; return "claude" }
    }

    private var sections: [UsageSection] {
        var all: [UsageSection] = vendorSections.map { .vendor($0) }
        if !shown.isEmpty { all.append(.claude) }
        return ProviderUsage.vendorOrder(all, label: { s in
            if case .vendor(let v) = s { return v.label }
            return "Claude"
        }, ready: { s in
            if case .vendor(let v) = s { return v.ready }
            return shown.contains { $0.effectiveState == "ok" }
        })
    }

    var body: some View {
        ScrollView {
            LazyVStack(spacing: 12) {
                if let error {
                    Label(error, systemImage: "exclamationmark.circle").font(.footnote).foregroundStyle(Palette.danger)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                if let note {
                    Label(note, systemImage: "checkmark.circle").font(.footnote).foregroundStyle(Palette.inkMuted)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                if accounts == nil && error == nil {
                    VStack(alignment: .leading, spacing: 12) {
                        ProviderCardSkeleton(index: 0)
                        ProviderCardSkeleton(index: 1)
                        ProviderCardSkeleton(index: 2)
                    }
                    .padding(.top, 8)
                } else {
                    topBlock
                    if shown.isEmpty && vendorSections.isEmpty && !loadingProviders {
                        Text(ProviderUsage.noProvider).font(.subheadline).foregroundStyle(Palette.inkFaint)
                            .multilineTextAlignment(.center).padding(.top, 24)
                    }
                    // Claude is a section like the others: shown only with accounts, in the same order (ready first, then by name).
                    // Each heading folds its section on this device.
                    ForEach(sections) { section in
                        let shut = folded.contains(section.id)
                        switch section {
                        case .claude:
                            SectionHeading(title: tr(A.claude), folded: shut) { fold(section.id) }.padding(.top, 6)
                            if !shut {
                                ForEach(Array(shown.enumerated()), id: \.element.id) { i, a in accountCard(a, pos: i) }
                                if shown.count > 1 {
                                    Button { switching = true } label: {
                                        HStack(spacing: 10) {
                                            VStack(alignment: .leading, spacing: 2) {
                                                Text(tr("Switch account")).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.ink)
                                                Text(tr("Put another account first for new chats; chats that wait on a usage limit go on with it"))
                                                    .font(.caption).foregroundStyle(Palette.inkFaint).fixedSize(horizontal: false, vertical: true)
                                            }
                                            Spacer(minLength: 4)
                                            Image(systemName: "chevron.right").font(.caption).foregroundStyle(Palette.inkFaint)
                                        }
                                        .padding(14).frame(maxWidth: .infinity, alignment: .leading).raisedCard()
                                    }
                                    .buttonStyle(PressableStyle())
                                }
                                Text(tr("Your chats use the first account in your order that has room. Pull down to check every account now."))
                                    .font(.caption).foregroundStyle(Palette.inkFaint)
                                    .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 4).padding(.top, 4)
                            }
                        case .vendor(let v):
                            // No add button here: the Claude heading has none either (each account's ⋯ menu adds one).
                            SectionHeading(title: v.label, folded: shut) { fold(section.id) }.padding(.top, 6)
                            if !shut {
                                ForEach(v.providers) { p in providerCard(p) }
                            }
                        }
                    }
                    if loadingProviders && vendorSections.isEmpty && accounts != nil {
                        ShimmerText(tr("Checking providers…"), font: .caption)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 4).padding(.top, 6)
                    }
                    // A Developer detail, as on the web (`devOn &&` around Compact long chats at).
                    if fullContext != nil, ListSettings.developer(store.personal) { advancedBlock }
                }
            }
            .padding(16)
        }
        .background(Palette.bg)
        .refreshable { await load(refresh: true) }
        .task { await load(refresh: false) }
        .navigationTitle(tr(SettingsTree.entry("accounts").key))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            // Add an account or a provider key (AddAccountView.swift); a shared server or a single computer.
            if store.addsAccounts {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { adding = true } label: { Image(systemName: "plus") }.accessibilityLabel(tr("Add account"))
                }
            }
        }
        .sheet(isPresented: $adding) {
            ProviderWizardView { Task { await load(refresh: false) } }
        }
        .sheet(isPresented: $switching, onDismiss: { Task { await load(refresh: false) } }) {
            AccountSwitchView(login: false)
        }
        .sheet(item: $providerSignIn, onDismiss: { Task { await load(refresh: false) } }) { p in
            NavigationStack {
                ScrollView {
                    ProviderSignInCard(provider: p) { updated in
                        note = tr("{name} is ready.", ["name": updated.name])
                        error = nil
                        providerSignIn = nil
                    }
                    .padding(16)
                }
                .background(Palette.bg)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button(tr("Close")) { providerSignIn = nil } } }
            }
        }
        .sheet(item: $signIn, onDismiss: { Task { await load(refresh: false) } }) { s in
            NavigationStack {
                ScrollView {
                    AddClaudeCard(mode: s.mode) { done in
                        note = s.note(done)
                        error = nil
                        signIn = nil
                    }
                    .padding(16)
                }
                .background(Palette.bg)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button(tr("Cancel")) { signIn = nil } } }
            }
        }
        .confirmationDialog(tr("Remove {name}?", ["name": removing?.displayName ?? ""]),
                            isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
                            titleVisibility: .visible, presenting: removing) { a in
            Button(tr("Remove"), role: .destructive) { remove(a) }
            Button(tr("Cancel"), role: .cancel) { removing = nil }
        }
        .confirmationDialog(tr("Remove {name}?", ["name": removingProvider?.name ?? ""]),
                            isPresented: Binding(get: { removingProvider != nil }, set: { if !$0 { removingProvider = nil } }),
                            titleVisibility: .visible, presenting: removingProvider) { p in
            Button(tr("Remove"), role: .destructive) { removeProvider(p) }
            Button(tr("Cancel"), role: .cancel) { removingProvider = nil }
        }
        .sheet(isPresented: $picking) {
            if let api = store.api {
                ModelPicker(current: isAuto ? .init(provider: "auto", model: "auto") : (use ?? .init(provider: "auto", model: "auto")), api: api) { provider, model in
                    picking = false
                    Task { await pickDefault(provider: provider, model: model) }
                }
            }
        }
    }

    // MARK: - The top block: Add provider, Preferred AI model, Automatic choice prefers, Priority of usage

    @ViewBuilder private var topBlock: some View {
        VStack(alignment: .leading, spacing: 12) {
            if store.addsAccounts {
                Button { adding = true } label: {
                    HStack(spacing: 10) {
                        Image(systemName: "plus.circle").foregroundStyle(Palette.inkMuted)
                        Text(tr(A.addProvider)).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.ink)
                        Spacer(minLength: 4)
                    }
                }
                .buttonStyle(.plain)
                Divider().overlay(Palette.line)
            }
            Button { picking = true } label: {
                HStack(spacing: 8) {
                    Text(tr(A.preferredModel)).font(.subheadline).foregroundStyle(Palette.ink)
                    Spacer(minLength: 4)
                    Text(defaultName).font(.subheadline).foregroundStyle(Palette.inkMuted).lineLimit(1).truncationMode(.middle)
                    Image(systemName: "chevron.up.chevron.down").font(.caption).foregroundStyle(Palette.inkFaint)
                }
            }
            .buttonStyle(.plain)
            .disabled(store.api == nil)
            Text(tr("The model new chats start on. Automatic picks one for each chat by how hard it looks. A model you pick in a chat wins there."))
                .font(.caption).foregroundStyle(Palette.inkFaint).fixedSize(horizontal: false, vertical: true)
            if isAuto {
                Divider().overlay(Palette.line)
                VStack(alignment: .leading, spacing: 8) {
                    Text(tr(A.automaticPrefers)).font(.subheadline).foregroundStyle(Palette.ink)
                    Picker(tr(A.automaticPrefers), selection: Binding(get: { routeMode ?? "balanced" }, set: { m in Task { await pickMode(m) } })) {
                        ForEach(Self.routeModes, id: \.id) { m in Text(tr(m.label)).tag(m.id) }
                    }
                    .pickerStyle(.segmented)
                    Text(tr("How often Automatic takes the strong model. Economy saves usage, Quality runs every chat on the strong model."))
                        .font(.caption).foregroundStyle(Palette.inkFaint).fixedSize(horizontal: false, vertical: true)
                }
            }
            if readySubs.count > 1 {
                Divider().overlay(Palette.line)
                subscriptionOrder
            }
        }
        .padding(14)
        .raisedCard()
    }

    /// Advanced: when a task's conversation gets compacted (the person's own setting, on all their devices).
    @ViewBuilder private var advancedBlock: some View {
        SectionHeading(title: tr(A.advanced)).padding(.top, 6)
        VStack(alignment: .leading, spacing: 8) {
            Text(tr(A.compactAt)).font(.subheadline).foregroundStyle(Palette.ink)
            Picker(tr(A.compactAt), selection: Binding(get: { fullContext ?? false }, set: { v in Task { await pickFullContext(v) } })) {
                Text("400k").tag(false) // i18n-ignore: a size
                Text("1M").tag(true) // i18n-ignore: a size
            }
            .pickerStyle(.segmented)
            Text(tr("400k is cheaper and faster per request, 1M keeps more context and uses more of the limits. On all your devices."))
                .font(.caption).foregroundStyle(Palette.inkFaint).fixedSize(horizontal: false, vertical: true)
        }
        .padding(14)
        .raisedCard()
    }

    // MARK: - Folding and the cards' ⋯ menus

    private func fold(_ id: String) {
        withAnimation(.snappy) {
            if folded.contains(id) { folded.remove(id) } else { folded.insert(id) }
        }
        UserDefaults.standard.set(Array(folded).sorted(), forKey: Self.foldedKey)
    }

    /// One Claude account with its ⋯ menu (the web's `accountRow`), the cap form and the Sharing editor below it.
    @ViewBuilder private func accountCard(_ a: AccountUsage, pos: Int) -> some View {
        let v = viewer
        let rowInUse = ProvidersPage.claudeInUse(inUse, has: hasInUse, active: a.active == true)
        let items = AccountMenu.items(a, pos: pos, usable: shown.count, all: accounts ?? [], viewer: v, inUse: rowInUse)
        let below: AnyView? = capFor == a.id
            ? AnyView(CapForm(cap: a.cap, onCancel: { capFor = nil }, onSave: { five, week in saveCap(a, five, week) }))
            : (v.admin && sharingFor == a.id)
                ? AnyView(SharingEditor(shares: AccountMenu.Shares(owner: a.owner ?? "company", sharedWith: a.sharedWith ?? []), people: people, name: personName,
                                        onChange: { c in share(a, c) }, onClose: { sharingFor = nil }))
                : nil
        UsageCard(account: a, inUse: rowInUse, menu: items, onMenu: { act($0, a) }, below: below)
    }

    /// A provider's card and its ⋯ menu (ProviderMenu.items): Sharing, Move up / down within its vendor, Account email,
    /// Use … first, Sign in / Sign in again, Edit, Replace / Enter key, Remove. Codex and Antigravity signed in with a
    /// subscription (`showsAccounts`) have no card of their own: one row per account, drawn like a Claude account's.
    @ViewBuilder private func providerCard(_ p: ProviderUsage) -> some View {
        if p.showsAccounts {
            let rows = p.accountRows
            let old = p.inUseId()
            ForEach(Array(rows.enumerated()), id: \.element.id) { i, a in providerAccountCard(a, agent: p, pos: i, inUse: ProvidersPage.rowInUse(inUse, has: hasInUse, id: a.id) ?? (a.id == old)) }
        } else {
            providerAccountCard(p, agent: nil, pos: 0)
        }
    }

    /// The ready subscriptions of the provider's vendor (Move up / Move down among them).
    private func vendorSubs(of p: ProviderUsage) -> [String] {
        let vendorId = ProviderUsage.vendorId(for: p.kind)
        return readySubs.filter { id in
            guard id != "claude", let match = (providers ?? []).first(where: { $0.id == id }) else { return false }
            return ProviderUsage.vendorId(for: match.kind) == vendorId
        }
    }

    /// One provider's card, or one account's row of its agent (`agent` set, `pos` its place in the person's order,
    /// `inUse`: the account new tasks take).
    @ViewBuilder private func providerAccountCard(_ p: ProviderUsage, agent: ProviderUsage?, pos: Int, inUse rowInUse: Bool = false) -> some View {
        let grants = p.accountGrants ?? []
        let canShare = viewer.admin && !grants.isEmpty
        let key = "provider:\(p.id)" // i18n-ignore: an id
        let vSubs = agent == nil ? self.vendorSubs(of: p) : []
        let cardInUse = agent == nil ? (ProvidersPage.rowInUse(inUse, has: hasInUse, id: p.id) ?? (use?.provider == p.id)) : rowInUse
        let items = agent.map { ProviderMenu.accountItems(p, pos: pos, agent: $0, viewer: viewer, personName: personName, adds: store.addsAccounts, inUse: hasInUse ? cardInUse : nil) }
            ?? ProviderMenu.items(p, vendorSubs: vSubs, viewer: viewer, personName: personName, adds: store.addsAccounts, inUse: hasInUse ? cardInUse : nil)
        let below: AnyView? = {
            if agent != nil && capFor == key {
                return AnyView(CapForm(cap: p.cap, onCancel: { capFor = nil }, onSave: { five, week in saveProviderCap(p, five, week) }))
            }
            if canShare && sharingFor == key {
                return AnyView(VStack(alignment: .leading, spacing: 14) {
                    ForEach(grants) { g in
                        VStack(alignment: .leading, spacing: 6) {
                            if grants.count > 1 {
                                Text("\(g.email.flatMap { $0.isEmpty ? nil : $0 } ?? personName(g.source)) · \(personName(g.owner))")
                                    .font(.caption.weight(.semibold)).foregroundStyle(Palette.inkMuted)
                            }
                            SharingEditor(shares: AccountMenu.Shares(owner: g.owner, sharedWith: g.sharedWith), people: people, name: personName,
                                          onChange: { c in shareGrant(p, g, c) }, onClose: { sharingFor = nil })
                        }
                    }
                })
            }
            if emailFor == p.id {
                return AnyView(ProviderEmailFormView(initial: p.email ?? "", onCancel: { emailFor = nil }) { mail in
                    saveProviderEmail(p, email: mail)
                })
            }
            if keyFor == p.id {
                return AnyView(ProviderKeyFormView(name: p.name, onCancel: { keyFor = nil }) { val in
                    saveProviderKey(p, value: val)
                })
            }
            // Edit is the agent's (`editFor` holds its id): under its card, or under its first account row.
            let edited = agent ?? p
            if editFor == edited.id && (agent == nil || pos == 0) {
                return AnyView(ProviderEditFormView(
                    provider: edited,
                    catalog: models.filter { $0.provider == edited.id },
                    modelsLoading: loadingProviders,
                    onCancel: { editFor = nil }
                ) { body in
                    saveProviderEdit(edited, body: body)
                })
            }
            return nil
        }()
        // An account row: a tap on one that is not in use makes it the one new tasks take, like a tap on a Claude account.
        let pick: (() -> Void)? = items.contains(.useFirst) && hasInUse ? { useForNew(agent ?? p, p.id) } : nil
        if let agent {
            let logo = ModelRows.logoKey(ModelRows.Provider(id: agent.id, name: agent.name, kind: agent.kind, ready: agent.ready, agent: agent.agent))
            ProviderUsageCard(provider: p, menu: items, onMenu: { actProvider($0, p, vendorSubs: vSubs, agent: agent) }, below: below,
                              account: ProviderUsageCard.AccountRow(logo: logo, inUse: rowInUse, onPick: pick))
        } else {
            ProviderUsageCard(provider: p, menu: items, onMenu: { actProvider($0, p, vendorSubs: vSubs) }, below: below, inUse: cardInUse, onPick: pick)
        }
    }

    private func actProvider(_ item: ProviderMenu.Item, _ p: ProviderUsage, vendorSubs: [String], agent: ProviderUsage? = nil) {
        let key = "provider:\(p.id)" // i18n-ignore: an id
        switch item {
        case .sharing:
            withAnimation(.snappy) {
                sharingFor = sharingFor == key ? nil : key
                emailFor = nil; keyFor = nil; editFor = nil
            }
        case .moveUp:
            if let agent { moveAccount(agent, p.id, -1) } else { Task { await moveInVendor(vendorSubs, p.id, -1) } }
        case .moveDown:
            if let agent { moveAccount(agent, p.id, 1) } else { Task { await moveInVendor(vendorSubs, p.id, 1) } }
        case .email(let current, let editable):
            if editable {
                withAnimation(.snappy) {
                    emailFor = emailFor == p.id ? nil : p.id
                    sharingFor = nil; keyFor = nil; editFor = nil
                }
            } else if let current, !current.isEmpty {
                UIPasteboard.general.string = current
                withAnimation(.snappy) { note = tr("Copied") }
            }
        case .preferGrant(let grantId, _):
            if let agent { useFirst(agent, grantId) } else { preferGrant(p, grantId: grantId) }
        case .useFirst:
            if hasInUse { useForNew(agent ?? p, p.id) } else if let agent { useFirst(agent, p.id) }
        case .addAccount:
            addAccount(agent ?? p)
        case .signIn:
            providerSignIn = p
        case .edit:
            // The agent's own settings: its form opens under its first account row.
            let id = (agent ?? p).id
            withAnimation(.snappy) {
                editFor = editFor == id ? nil : id
                sharingFor = nil; emailFor = nil; keyFor = nil
            }
        case .key:
            withAnimation(.snappy) {
                keyFor = keyFor == p.id ? nil : p.id
                sharingFor = nil; emailFor = nil; editFor = nil
            }
        case .remove:
            removingProvider = p
        case .checkAgain:
            guard let api = store.api else { return }
            Task {
                do { _ = try await api.providerCheck(p.id); error = nil } catch { self.error = error.localizedDescription }
                await load(refresh: false)
            }
        case .cap:
            withAnimation(.snappy) {
                capFor = capFor == key ? nil : key
                sharingFor = nil; emailFor = nil; keyFor = nil; editFor = nil
            }
        }
    }

    /// A Codex, Antigravity or plan account's usage cap, like a Claude account's (saveCap).
    private func saveProviderCap(_ p: ProviderUsage, _ five: Int?, _ week: Int?) {
        guard let api = store.api else { return }
        capFor = nil
        let name = p.email.flatMap { $0.isEmpty ? nil : $0 } ?? p.name
        Task {
            do {
                let cap = try await api.providerCap(p.id, fiveHour: five, sevenDay: week)
                let text = AccountMenu.capText(cap)
                note = text.isEmpty ? tr("{name}: no usage cap", ["name": name]) : tr("{name}: chats stop using it at {cap}", ["name": name, "cap": text])
                error = nil
            } catch {
                self.error = error.localizedDescription
            }
            await load(refresh: false)
        }
    }

    private func moveInVendor(_ vendorSubs: [String], _ id: String, _ delta: Int) async {
        guard let i = vendorSubs.firstIndex(of: id), i + delta >= 0, i + delta < vendorSubs.count else { return }
        let other = vendorSubs[i + delta]
        var ready = readySubs
        guard let a = ready.firstIndex(of: id), let b = ready.firstIndex(of: other) else { return }
        ready.swapAt(a, b)
        let order = ready + subs.filter { !ready.contains($0) }
        let was = subs
        subs = order
        let ok = await saveFallback(["order": order])
        if !ok { subs = was }
    }

    /// Move up / Move down: the account swaps places with its neighbour in the agent's order (web `movedOrder`).
    private func moveAccount(_ agent: ProviderUsage, _ id: String, _ delta: Int) {
        guard let api = store.api else { return }
        let before = agent.accountRows.map(\.id)
        let order = AccountMenu.moveInOrder(before, id, delta)
        guard order != before else { return }
        Task {
            do {
                try await api.providerAccountOrder(agent.id, order: order)
                error = nil
            } catch {
                self.error = error.localizedDescription
            }
            await load(refresh: false)
        }
    }

    /// Prioritize this account until its limit without rewriting the account order.
    private func useForNew(_ agent: ProviderUsage, _ account: String) {
        guard let api = store.api else { return }
        Task {
            do {
                try await api.useForNew(agent: agent.id, account: account)
                error = nil
            } catch {
                self.error = error.localizedDescription
            }
            await load(refresh: false)
        }
    }

    private func useClaudeForNew(_ a: AccountUsage) {
        guard let api = store.api else { return }
        Task {
            do {
                if !viewer.multiplayer && a.active != true { try await api.switchAccount(a) }
                try await api.useForNew(agent: "claude", account: a.id)
                error = nil
            } catch {
                self.error = error.localizedDescription
            }
            await load(refresh: false)
        }
    }

    /// Use first: the account (or a shared server's grant of it) goes first in the agent's order.
    private func useFirst(_ agent: ProviderUsage, _ first: String) {
        guard let api = store.api else { return }
        let order = ProviderMenu.useFirstOrder(agent, first: first, me: viewer.me)
        Task {
            do {
                try await api.providerAccountOrder(agent.id, order: order)
                error = nil
            } catch {
                self.error = error.localizedDescription
            }
            await load(refresh: false)
        }
    }

    /// Add account: a new provider of the agent's kind (the server names it codex-N), then its sign-in.
    private func addAccount(_ agent: ProviderUsage) {
        guard let api = store.api else { return }
        Task {
            do {
                let st = try await api.addProvider(kind: agent.kind)
                error = nil
                providerSignIn = st
            } catch {
                self.error = error.localizedDescription
            }
            await load(refresh: false)
        }
    }

    private func preferGrant(_ p: ProviderUsage, grantId: String) {
        guard let api = store.api else { return }
        let order = ProviderMenu.preferOrder(p, grantId: grantId, me: viewer.me)
        Task {
            do {
                try await api.providerAccountOrder(p.id, order: order)
                error = nil
            } catch {
                self.error = error.localizedDescription
            }
            await load(refresh: false)
        }
    }

    private func saveProviderEmail(_ p: ProviderUsage, email: String) {
        guard let api = store.api else { return }
        Task {
            do {
                try await api.providerEmail(p.id, email: email)
                withAnimation(.snappy) { emailFor = nil; error = nil }
            } catch {
                self.error = error.localizedDescription
            }
            await load(refresh: false)
        }
    }

    private func saveProviderKey(_ p: ProviderUsage, value: String) {
        guard let api = store.api else { return }
        Task {
            do {
                let st = try await api.setProviderKey(p.id, value: value)
                withAnimation(.snappy) {
                    keyFor = nil
                    if st.ready { note = tr("{name}: key saved.", ["name": st.name]); error = nil }
                    else { error = "\(st.name): \(st.status)" }
                }
            } catch {
                self.error = error.localizedDescription
            }
            await load(refresh: false)
        }
    }

    private func saveProviderEdit(_ p: ProviderUsage, body: [String: Any]) {
        guard let api = store.api else { return }
        Task {
            do {
                _ = try await api.updateProvider(p.id, body: body)
                withAnimation(.snappy) { editFor = nil; error = nil }
            } catch {
                self.error = error.localizedDescription
            }
            await load(refresh: false)
        }
    }

    private func removeProvider(_ p: ProviderUsage) {
        guard let api = store.api else { return }
        removingProvider = nil
        withAnimation(.snappy) { providers = providers?.filter { $0.id != p.id } }
        Task {
            do {
                try await api.removeProvider(p.id)
                withAnimation(.snappy) { note = tr("{name} removed.", ["name": p.name]); error = nil }
            } catch {
                self.error = error.localizedDescription
            }
            await load(refresh: false)
        }
    }

    private func act(_ item: AccountMenu.Item, _ a: AccountUsage) {
        switch item {
        case .moveUp: reorder(a, -1)
        case .moveDown: reorder(a, 1)
        case .useForNew: useClaudeForNew(a)
        case .check:
            guard let api = store.api else { return }
            Task {
                do { try await api.accountCheck(a.id); error = nil } catch { self.error = error.localizedDescription }
                await load(refresh: false)
            }
        case .signInAgain:
            let name = a.displayName
            signIn = SignInSheet(id: "again:\(a.id)", mode: .again(id: a.id, name: name)) { _ in tr("{name} is signed in again.", ["name": name]) } // i18n-ignore: an id
        case .bringConnectors:
            let alone = a.owner != nil && a.owner == store.me?.person && (a.sharedWith ?? []).isEmpty
            signIn = SignInSheet(id: "upgrade:\(a.id)", mode: .upgrade(id: a.id, email: a.email, name: a.displayName, alone: alone)) { done in // i18n-ignore: an id
                tr("{email} added. Your chats now get your claude.ai connectors.", ["email": done.email])
            }
        case .cap: withAnimation(.snappy) { capFor = capFor == a.id ? nil : a.id; sharingFor = nil }
        case .sharing: withAnimation(.snappy) { sharingFor = sharingFor == a.id ? nil : a.id; capFor = nil }
        case .moreUsage: openURL(AccountMenu.claudeUsageURL)
        case .remove: removing = a
        }
    }

    /// Move up / Move down: instant (the ranks change here), then saved; a failure shows the error and loads again.
    private func reorder(_ a: AccountUsage, _ delta: Int) {
        guard let api = store.api else { return }
        let before = shown.map(\.id)
        let ids = AccountMenu.moveInOrder(before, a.id, delta)
        guard ids != before else { return }
        withAnimation(.snappy) {
            accounts = accounts?.map { x in
                var x = x
                if let i = ids.firstIndex(of: x.id) { x.rank = i }
                return x
            }
        }
        Task {
            do { try await api.accountOrder(ids); error = nil } catch { self.error = error.localizedDescription }
            await load(refresh: false)
        }
    }

    private func saveCap(_ a: AccountUsage, _ five: Int?, _ week: Int?) {
        guard let api = store.api else { return }
        capFor = nil
        Task {
            do {
                let cap = try await api.accountCap(a.id, fiveHour: five, sevenDay: week)
                let text = AccountMenu.capText(cap)
                note = text.isEmpty ? tr("{name}: no usage cap", ["name": a.displayName]) : tr("{name}: chats stop using it at {cap}", ["name": a.displayName, "cap": text])
                error = nil
            } catch {
                self.error = error.localizedDescription
            }
            await load(refresh: false)
        }
    }

    /// Sharing: instant (the editor changes here), then saved; a failure shows the error and loads the real state.
    private func share(_ a: AccountUsage, _ c: AccountMenu.SharingChange) {
        guard let api = store.api else { return }
        accounts = accounts?.map { x in
            guard x.id == a.id else { return x }
            var x = x
            let next = AccountMenu.Shares(owner: x.owner ?? "company", sharedWith: x.sharedWith ?? []).applying(c)
            x.owner = next.owner
            x.sharedWith = next.sharedWith
            return x
        }
        Task {
            do { try await api.accountSharing(a.id, c); error = nil } catch { self.error = error.localizedDescription }
            await load(refresh: false)
        }
    }

    private func shareGrant(_ p: ProviderUsage, _ g: ProviderUsage.AccountGrant, _ c: AccountMenu.SharingChange) {
        guard let api = store.api else { return }
        func apply(_ x: ProviderUsage) -> ProviderUsage {
            var x = x
            x.accounts = x.accounts?.map(apply)
            guard x.id == p.id else { return x }
            x.accountGrants = x.accountGrants?.map { y in
                guard y.id == g.id else { return y }
                var y = y
                let next = AccountMenu.Shares(owner: y.owner, sharedWith: y.sharedWith).applying(c)
                y.owner = next.owner
                y.sharedWith = next.sharedWith
                return y
            }
            return x
        }
        providers = providers?.map(apply)
        Task {
            do { try await api.providerAccountSharing(p.id, accountId: g.id, c); error = nil } catch { self.error = error.localizedDescription }
            await load(refresh: false)
        }
    }

    /// Remove: the card goes at once; a failure shows the error, and the list loads again either way.
    private func remove(_ a: AccountUsage) {
        removing = nil
        guard let api = store.api else { return }
        withAnimation(.snappy) { accounts = accounts?.filter { $0.id != a.id } }
        Task {
            do {
                try await api.accountRemove(a.id)
                note = tr("{name} removed.", ["name": a.displayName])
                error = nil
            } catch {
                self.error = error.localizedDescription
            }
            await load(refresh: false)
        }
    }

    private func pickFullContext(_ v: Bool) async {
        guard let api = store.api, v != fullContext else { return }
        let was = fullContext
        fullContext = v
        do { fullContext = try await api.setPersonal("fullContext", v).fullContext; error = nil } catch {
            fullContext = was
            self.error = error.localizedDescription
        }
    }

    /// The default model in words: Automatic, else the model's label (GET /api/models), else its id.
    private var defaultName: String {
        guard let use, !isAuto else { return tr("Automatic") }
        if let m = models.first(where: { $0.provider == use.provider && $0.id == use.model }) { return m.name }
        return use.model
    }

    @ViewBuilder private var subscriptionOrder: some View {
        let by = fallback?.by ?? "order"
        let ready = readySubs
        VStack(alignment: .leading, spacing: 8) {
            Text(tr(A.subscriptionOrder)).font(.subheadline).foregroundStyle(Palette.ink)
            Picker(tr("Which provider goes next"), selection: Binding(get: { by }, set: { b in Task { await saveFallback(["by": b]) } })) {
                Text(tr("Your order")).tag("order")
                Text(tr("Most room left")).tag("room")
            }
            .pickerStyle(.segmented)
            ForEach(Array(ready.enumerated()), id: \.element) { i, id in
                HStack(spacing: 8) {
                    Text("\(i + 1)").font(.caption.monospacedDigit()).foregroundStyle(Palette.inkFaint) // i18n-ignore
                    Text(subName(id)).font(.subheadline).foregroundStyle(Palette.ink).lineLimit(1)
                    Spacer(minLength: 4)
                    let ask = (switchModes[id] ?? "auto") == "ask"
                    Button { Task { await setMode(id, ask ? "auto" : "ask") } } label: { Text(ask ? tr("Ask first") : tr("Auto")).font(.caption) }
                        .buttonStyle(.bordered).controlSize(.mini)
                        .accessibilityLabel(ask ? tr("Asks first before it is used. Click to let Taskdesk switch to it automatically.") : tr("Taskdesk switches to it automatically. Click to ask first instead."))
                    Button { Task { await move(id, -1) } } label: { Image(systemName: "arrow.up") }
                        .buttonStyle(.borderless).disabled(i == 0).accessibilityLabel(tr("Move up"))
                    Button { Task { await move(id, 1) } } label: { Image(systemName: "arrow.down") }
                        .buttonStyle(.borderless).disabled(i == ready.count - 1).accessibilityLabel(tr("Move down"))
                }
            }
            Text(by == "room"
                 ? tr("Subscriptions and API keys are equals. Automatic walks down this list, and when one runs out the next one that switches automatically takes over: the one with the most usage left (your order breaks ties). It stops at one that asks first; after you approve it, it goes on in this order.")
                 : tr("Subscriptions and API keys are equals. Automatic walks down this list, and when one runs out the next one that switches automatically takes over. It stops at one that asks first; after you approve it, it goes on in this order. Subscriptions switch automatically by default, API keys ask first."))
                .font(.caption).foregroundStyle(Palette.inkFaint).fixedSize(horizontal: false, vertical: true)
        }
    }

    /// One provider's switch mode (web/SubscriptionOrder.tsx `setMode`): only the person's own setting changes, the order stays.
    private func setMode(_ id: String, _ mode: String) async {
        let was = switchModes
        switchModes[id] = mode
        var modes = fallback?.modes ?? [:]
        modes[id] = mode
        let ok = await saveFallback(["modes": modes])
        if !ok { switchModes = was }
    }

    private func subName(_ id: String) -> String {
        id == "claude" ? "Claude" : ((providers ?? []).first { $0.id == id }?.name ?? id) // i18n-ignore: a product name
    }

    private func pickDefault(provider: String, model: String?) async {
        guard let api = store.api else { return }
        let was = use
        let next = ModelRows.Pick(provider: provider, model: model ?? (provider == "auto" ? "auto" : ""))
        withAnimation(.snappy) { use = next }
        do {
            try await api.setDefaultModel(provider: provider, model: model ?? "auto")
            error = nil
        } catch {
            withAnimation(.snappy) { use = was }
            self.error = error.localizedDescription
        }
    }

    /// `record`: offer Undo in the toast, as the web's (ModelsPage.tsx), not for the Undo itself.
    private func pickMode(_ m: String, record: Bool = true) async {
        guard let api = store.api, m != (routeMode ?? "balanced") else { return }
        let was = routeMode
        routeMode = m
        do {
            routeMode = try await api.setPersonal("routeMode", m).routeMode ?? m
            error = nil
            if record, let label = Self.routeModes.first(where: { $0.id == m })?.label {
                let back = was ?? "balanced"
                store.show(tr("Automatic: {mode}", ["mode": tr(label)]), undo: { Task { await pickMode(back, record: false) } }, reopen: nil)
            }
        } catch {
            routeMode = was
            self.error = error.localizedDescription
        }
    }

    /// Moves a subscription one up or down among the ready ones; the others keep their place after them (web `reorder`).
    private func move(_ id: String, _ delta: Int) async {
        var ready = readySubs
        guard let i = ready.firstIndex(of: id), i + delta >= 0, i + delta < ready.count else { return }
        ready.swapAt(i, i + delta)
        let order = ready + subs.filter { !ready.contains($0) }
        let was = subs
        subs = order
        let ok = await saveFallback(["order": order])
        if !ok { subs = was }
    }

    @discardableResult private func saveFallback(_ change: [String: Any]) async -> Bool {
        guard let api = store.api else { return false }
        let was = fallback
        if let by = change["by"] as? String { fallback = .init(by: by, order: fallback?.order ?? [], modes: fallback?.modes) }
        do {
            let r = try await api.setPersonal("fallback", change)
            if let f = r.fallback { fallback = f }
            error = nil
            return true
        } catch {
            fallback = was
            self.error = error.localizedDescription
            return false
        }
    }

    private func load(refresh: Bool) async {
        #if targetEnvironment(simulator)
        // Give each subscription its own screenshot without needing a live sign-in on CI.
        if let kind = UserDefaults.standard.string(forKey: "demoAccounts") {
            let now = Date().timeIntervalSince1970 * 1000
            let grok = kind == "acp"
            let google = kind == "antigravity"
            let name = grok ? "Grok Build" : (google ? "Antigravity" : "Codex")
            let plan = grok ? "SuperGrok" : (google ? "Google AI Pro" : "ChatGPT Plus")
            accounts = []
            providers = [ProviderUsage(runningTasks: 2, checkedAt: now, id: grok ? "grok-build" : kind,
                kind: kind, name: name, agent: grok ? "grok-build" : nil, email: "alex@example.com",
                plan: plan, ready: true, status: tr("Signed in"),
                usage: [.init(group: "", window: "5h", pct: kind == "codex" ? 85 : 35, resetsAt: now + 7200000)],
                cap: .init(fiveHour: 80), subscription: true)]
            return
        }
        #endif
        guard let api = store.api else { return }
        loadingProviders = true
        await withTaskGroup(of: Void.self) { group in
            group.addTask {
                do {
                    let list = try await api.accounts(refresh: refresh)
                    await MainActor.run {
                        withAnimation(.snappy) { accounts = list; error = nil }
                    }
                } catch {
                    await MainActor.run { self.error = error.localizedDescription }
                }
            }
            group.addTask {
                do {
                    let page = try await api.providersPage()
                    await MainActor.run {
                        withAnimation(.snappy) {
                            providers = page.providers
                            loadingProviders = false
                            use = page.use
                            inUse = page.inUse
                            hasInUse = page.hasInUse
                            if let s = page.subscriptions { subs = s }
                            if let f = page.fallback { fallback = f }
                            if let m = page.switchModes { switchModes = m }
                        }
                    }
                } catch {
                    // Older servers do not expose GET /api/providers to the phone: keep Claude accounts working cleanly.
                    await MainActor.run {
                        if providers == nil { providers = [] }
                        loadingProviders = false
                    }
                }
            }
            group.addTask {
                // The default model's label; Automatic's mode (an older server: none, then Balanced shows).
                let list = (try? await api.models()) ?? []
                let personal = try? await api.personalSettings()
                await MainActor.run {
                    if !list.isEmpty { models = list }
                    if let personal {
                        routeMode = personal.routeMode
                        fullContext = personal.fullContext
                        if fallback == nil, let f = personal.fallback { fallback = f }
                    }
                }
            }
        }
    }
}

/// GET /api/providers as a whole: the providers, the default model of new tasks (`use`; Automatic is provider "auto")
/// and the person's subscriptions in their order (server/fallback.ts).
struct ProvidersPage: Decodable {
    var providers: [ProviderUsage]
    var use: ModelRows.Pick?
    var subscriptions: [String]?
    var fallback: PersonalSettings.Fallback?
    var switchModes: [String: String]?
    /// "In use": the one account across every agent that new tasks take (web/inuse.ts, worked out by the server; the
    /// phone only shows it). `hasInUse` false: a server from before it, the rows keep their own old rule.
    var inUse: InUse?
    var hasInUse = false

    struct InUse: Decodable, Equatable { var agent: String; var account: String }

    enum CodingKeys: String, CodingKey { case providers, use, subscriptions, fallback, switchModes, inUse }
    init(from d: Decoder) throws {
        let c = try d.container(keyedBy: CodingKeys.self)
        providers = try c.decode([ProviderUsage].self, forKey: .providers)
        use = try c.decodeIfPresent(ModelRows.Pick.self, forKey: .use)
        subscriptions = try c.decodeIfPresent([String].self, forKey: .subscriptions)
        fallback = try c.decodeIfPresent(PersonalSettings.Fallback.self, forKey: .fallback)
        switchModes = try c.decodeIfPresent([String: String].self, forKey: .switchModes)
        hasInUse = c.contains(.inUse)
        inUse = try c.decodeIfPresent(InUse.self, forKey: .inUse)
    }
    init(providers: [ProviderUsage], use: ModelRows.Pick? = nil, subscriptions: [String]? = nil, fallback: PersonalSettings.Fallback? = nil, switchModes: [String: String]? = nil, inUse: InUse? = nil, hasInUse: Bool = false) {
        self.providers = providers; self.use = use; self.subscriptions = subscriptions; self.fallback = fallback; self.switchModes = switchModes; self.inUse = inUse; self.hasInUse = hasInUse
    }

    /// Whether a Claude account row carries "In use" (`active`: the active Claude account), else nil (older server).
    static func claudeInUse(_ inUse: InUse?, has: Bool, active: Bool) -> Bool? { has ? (inUse?.agent == "claude" && active) : nil }
    /// Whether an agent's account row (or a provider card) carries it, else nil (older server).
    static func rowInUse(_ inUse: InUse?, has: Bool, id: String) -> Bool? { has ? inUse?.account == id : nil }
}

extension API {
    func providersPage() async throws -> ProvidersPage {
        try JSONDecoder().decode(ProvidersPage.self, from: await send("/api/providers", timeout: 35))
    }
    /// Prioritize the selected account until it runs out.
    func useForNew(agent: String, account: String) async throws {
        _ = try await send("/api/providers/in-use", method: "POST", body: ["agent": agent, "account": account], timeout: 20)
    }
    /// Settings › AI providers › Preferred AI model: the model new tasks start on (POST /api/use, routes/accounts.ts);
    /// provider "auto" is Automatic. Tasks that wait on a usage limit go on with it.
    func setDefaultModel(provider: String, model: String) async throws {
        _ = try await send("/api/use", method: "POST", body: ["provider": provider, "model": model], timeout: 20)
    }

    // A Claude account's ⋯ menu (routes/accounts.ts), as the web's api.ts.
    /// The person's own order of the Claude accounts (a shared server).
    func accountOrder(_ order: [String]) async throws {
        _ = try await send("/api/accounts/order", method: "POST", body: ["order": order], timeout: 20)
    }
    /// Checks the account again now (a skipped one may be fine again).
    func accountCheck(_ id: String) async throws {
        _ = try await send("/api/accounts/\(API.pathPart(id))/check", method: "POST", body: [:], timeout: 30)
    }
    /// The usage cap in percent of each window; nil: no cap there. Answers the cap as saved.
    func accountCap(_ id: String, fiveHour: Int?, sevenDay: Int?) async throws -> AccountUsage.Cap? {
        struct R: Decodable { var cap: AccountUsage.Cap? }
        let body: [String: Any] = ["fiveHour": fiveHour.map { $0 as Any } ?? (NSNull() as Any), "sevenDay": sevenDay.map { $0 as Any } ?? (NSNull() as Any)]
        let data = try await send("/api/accounts/\(API.pathPart(id))/cap", method: "POST", body: body, timeout: 20)
        return (try? JSONDecoder().decode(R.self, from: data))?.cap
    }
    /// A Codex, Antigravity or plan account's usage cap (routes/accounts.ts), like `accountCap`; nil: no cap there.
    func providerCap(_ id: String, fiveHour: Int?, sevenDay: Int?) async throws -> AccountUsage.Cap? {
        struct R: Decodable { var cap: AccountUsage.Cap? }
        let body: [String: Any] = ["fiveHour": fiveHour.map { $0 as Any } ?? (NSNull() as Any), "sevenDay": sevenDay.map { $0 as Any } ?? (NSNull() as Any)]
        let data = try await send("/api/providers/\(API.pathPart(id))/cap", method: "POST", body: body, timeout: 20)
        return (try? JSONDecoder().decode(R.self, from: data))?.cap
    }
    /// Checks a provider account again now (a limited or capped one may have room again); answers its status.
    func providerCheck(_ id: String) async throws -> ProviderUsage? {
        let data = try await send("/api/providers/\(API.pathPart(id))/check", method: "POST", body: [:], timeout: 35)
        return try? JSONDecoder().decode(ProviderUsage.self, from: data)
    }
    /// Owner and who shares the account (admins).
    func accountSharing(_ id: String, _ change: AccountMenu.SharingChange) async throws {
        _ = try await send("/api/accounts/\(API.pathPart(id))/sharing", method: "POST", body: change.body, timeout: 20)
    }
    /// Removes the account (on a single computer its id is its email).
    func accountRemove(_ id: String) async throws {
        _ = try await send("/api/accounts/\(API.pathPart(id))/delete", method: "POST", body: [:], timeout: 20)
    }
    /// Owner and who shares one person's account of a provider (admins).
    func providerAccountSharing(_ provider: String, accountId: String, _ change: AccountMenu.SharingChange) async throws {
        var body = change.body
        body["accountId"] = accountId
        _ = try await send("/api/providers/\(API.pathPart(provider))/sharing", method: "POST", body: body, timeout: 20)
    }
    /// Add-provider wizard catalog (GET /api/providers/catalog).
    func providerCatalog() async throws -> ProviderCatalog {
        try JSONDecoder().decode(ProviderCatalog.self, from: await send("/api/providers/catalog", timeout: 25))
    }
    /// One provider's live status (GET /api/providers/<id>/status).
    func providerStatus(_ id: String) async throws -> ProviderUsage {
        try JSONDecoder().decode(ProviderUsage.self, from: await send("/api/providers/\(API.pathPart(id))/status", timeout: 35))
    }
    /// Adds a provider with custom fields (POST /api/providers).
    func addProvider(_ body: [String: Any]) async throws -> ProviderUsage {
        try JSONDecoder().decode(ProviderUsage.self, from: await send("/api/providers", method: "POST", body: body, timeout: 35))
    }
    /// Edits a provider's name, address, key name, keyless flag, or favourite models (POST /api/providers/<id>).
    func updateProvider(_ id: String, body: [String: Any]) async throws -> ProviderUsage {
        try JSONDecoder().decode(ProviderUsage.self, from: await send("/api/providers/\(API.pathPart(id))", method: "POST", body: body, timeout: 35))
    }
    /// Removes a provider (POST /api/providers/<id>/delete).
    func removeProvider(_ id: String) async throws {
        _ = try await send("/api/providers/\(API.pathPart(id))/delete", method: "POST", body: [:], timeout: 20)
    }
    /// Sets the account email shown for a provider (POST /api/providers/<id>/email).
    func providerEmail(_ id: String, email: String) async throws {
        _ = try await send("/api/providers/\(API.pathPart(id))/email", method: "POST", body: ["email": email], timeout: 20)
    }
    /// Sets the person's preferred order among shared accounts of a provider (POST /api/providers/<id>/account-order).
    func providerAccountOrder(_ id: String, order: [String]) async throws {
        _ = try await send("/api/providers/\(API.pathPart(id))/account-order", method: "POST", body: ["order": order], timeout: 20)
    }
    /// Starts a Codex or Antigravity sign-in without a terminal (POST /api/providers/<id>/login).
    func providerLogin(_ id: String) async throws -> String {
        struct R: Decodable { var terminalId: String }
        return try JSONDecoder().decode(R.self, from: await send("/api/providers/\(API.pathPart(id))/login", method: "POST", body: [:], timeout: 25)).terminalId
    }
    /// Polls a terminal-less provider sign-in (GET /api/providers/<id>/login/<terminalId>).
    func providerLoginStatus(_ id: String, terminalId: String) async throws -> ProviderSignInState {
        try JSONDecoder().decode(ProviderSignInState.self, from: await send("/api/providers/\(API.pathPart(id))/login/\(API.pathPart(terminalId))", timeout: 20))
    }
    /// Sends the pasted code to an Antigravity sign-in (POST /api/providers/<id>/login/<terminalId>/code).
    func providerLoginCode(_ id: String, terminalId: String, code: String) async throws {
        _ = try await send("/api/providers/\(API.pathPart(id))/login/\(API.pathPart(terminalId))/code", method: "POST", body: ["code": code], timeout: 20)
    }
}

private struct SectionHeading: View {
    let title: String
    /// With `onFold`: a button with a chevron that folds the section on this device (the web's section title).
    var folded = false
    var onFold: (() -> Void)? = nil
    var body: some View {
        if let onFold {
            Button(action: onFold) {
                HStack(spacing: 6) {
                    Image(systemName: "chevron.down").font(.caption2.weight(.semibold))
                        .rotationEffect(.degrees(folded ? -90 : 0))
                    Text(title).font(.footnote.weight(.semibold))
                    Spacer(minLength: 0)
                }
                .foregroundStyle(Palette.inkMuted)
                .padding(.horizontal, 4)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(folded ? tr("Show") : tr("Fold"))
            .accessibilityValue(title)
            .accessibilityAddTraits(.isHeader)
        } else {
            Text(title)
                .font(.footnote.weight(.semibold))
                .foregroundStyle(Palette.inkMuted)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 4)
        }
    }
}

private struct ProviderUsageCard: View {
    let provider: ProviderUsage
    var menu: [ProviderMenu.Item] = []
    var onMenu: ((ProviderMenu.Item) -> Void)? = nil
    var below: AnyView? = nil
    /// A provider card without account rows (an API key, a local model): it is the one new tasks take.
    var inUse = false
    var onPick: (() -> Void)? = nil
    /// One account row of an agent (Codex, Antigravity, an ACP agent on its plan), drawn like a Claude account: the
    /// agent's logo, the account's email (else its name), the plan and the usage cap as the subtitle, the same badges
    /// and footer as a Claude account, a tap puts it first.
    var account: AccountRow? = nil

    struct AccountRow {
        var logo: String
        var inUse: Bool
        var onPick: (() -> Void)?
    }

    private var title: String {
        guard account != nil, let mail = provider.email, !mail.isEmpty else { return provider.name }
        return mail
    }

    var body: some View {
        let now = Date().timeIntervalSince1970 * 1000
        let groups = provider.ready ? provider.groups(now: now) : []
        let limit = provider.ready ? provider.limit(now: now) : nil
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 12) {
                head(limit: limit)
                if account == nil, let until = limit?.resetsAt {
                    Text(tr("Usable again {when}", ["when": resetText(until)])).font(.footnote).foregroundStyle(Palette.inkMuted)
                }
                bars(groups)
                // An account row: the same footer as a Claude account's (what it has: when it is usable again).
                if let account {
                    AccountFooter(tasks: provider.runningTasks, usableAgain: AccountRowState.of(provider, inUse: account.inUse, now: now).usableAgain, checked: .some(provider.checkedAt.map { Date(timeIntervalSince1970: $0 / 1000) }))
                }
            }
            .contentShape(Rectangle())
            // Only an account row that is not first takes a tap (the menu and the forms below keep their own).
            .gesture(TapGesture().onEnded { (account?.onPick ?? onPick)?() }, including: (account?.onPick ?? onPick) != nil ? .all : .subviews)
            .accessibilityAddTraits((account?.onPick ?? onPick) != nil ? .isButton : [])
            if let below { below }
        }
        .padding(14)
        .raisedCard()
        .accessibilityElement(children: menu.isEmpty ? .combine : .contain)
    }

    @ViewBuilder private func head(limit: ProviderUsage.LimitState?) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            VStack(alignment: .leading, spacing: 2) {
                if let account {
                    HStack(spacing: 8) {
                        ProviderLogo(key: account.logo, size: 16)
                        Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.ink).lineLimit(1).truncationMode(.middle)
                    }
                    let sub = ProviderMenu.accountSub(provider)
                    if !sub.isEmpty { Text(sub).font(.caption).foregroundStyle(Palette.inkFaint).fixedSize(horizontal: false, vertical: true) }
                    if !provider.ready && !provider.status.isEmpty {
                        Text(provider.status).font(.caption).foregroundStyle(Palette.danger).fixedSize(horizontal: false, vertical: true)
                    }
                } else {
                    Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.ink).lineLimit(1).truncationMode(.middle)
                    if let email = provider.email { Text(email).font(.caption).textSelection(.enabled) }
                    if !provider.status.isEmpty {
                        Text(provider.status).font(.caption).foregroundStyle(provider.ready ? Palette.inkFaint : Palette.danger)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            Spacer(minLength: 4)
            if let account {
                let state = AccountRowState.of(provider, inUse: account.inUse)
                RowBadgeView(state: state)
                // In use but out of room right now: new tasks still start here and wait (web/inuse.ts).
                if account.inUse && state != .inUse { RowBadgeView(state: .inUse) }
            } else {
                ProviderStateBadge(ready: provider.ready, limited: limit != nil, inUse: inUse)
            }
            if !menu.isEmpty {
                Menu {
                    ForEach(menu, id: \.self) { item in
                        Button(role: item.isDestructive ? ButtonRole.destructive : nil) { onMenu?(item) } label: {
                            Text(ProviderMenu.label(item))
                        }
                        .disabled(item.disabled)
                    }
                } label: { MoreIcon() }
                .accessibilityLabel(tr("More for {label}", ["label": title]))
            }
        }
    }

    @ViewBuilder private func bars(_ groups: [ProviderUsage.Group]) -> some View {
        if groups.count == 1 {
            VStack(spacing: 10) {
                ForEach(groups[0].windows) { w in
                    UsageBar(label: w.label, window: w.window)
                }
            }
        } else if groups.count > 1 {
            VStack(alignment: .leading, spacing: 12) {
                ForEach(Array(groups.enumerated()), id: \.element.id) { idx, g in
                    if idx > 0 { Divider().overlay(Palette.line) }
                    VStack(alignment: .leading, spacing: 8) {
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            Text(g.name).font(.caption.weight(.semibold)).foregroundStyle(Palette.ink)
                            Spacer(minLength: 4)
                            if g.limited {
                                Text(tr("Limited")).font(.caption.weight(.semibold))
                                    .padding(.horizontal, 8).frame(minHeight: 20)
                                    .background(Palette.dangerSoft, in: Capsule())
                                    .foregroundStyle(Palette.danger)
                                    .fixedSize()
                            }
                        }
                        if g.limited, let until = g.limitedUntil {
                            Text(tr("Usable again {when}", ["when": resetText(until)])).font(.caption).foregroundStyle(Palette.inkMuted)
                        }
                        VStack(spacing: 10) {
                            ForEach(g.windows) { w in
                                UsageBar(label: w.label, window: w.window)
                            }
                        }
                    }
                }
            }
        }
    }
}

private struct ProviderEmailFormView: View {
    let initial: String
    let onCancel: () -> Void
    let onSave: (String) -> Void
    @State private var email = ""
    @State private var started = false

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Divider().overlay(Palette.line)
            Text(tr("Account email")).font(.caption).foregroundStyle(Palette.inkMuted)
            TextField(tr("Account email"), text: $email)
                .keyboardType(.emailAddress).textContentType(.emailAddress)
                .textInputAutocapitalization(.never).autocorrectionDisabled()
                .padding(10).overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Palette.line))
            HStack(spacing: 10) {
                Spacer(minLength: 0)
                Button(action: onCancel) { CardButtonLabel(text: tr("Cancel"), primary: false) }.buttonStyle(PressableStyle())
                Button { onSave(email.trimmingCharacters(in: .whitespacesAndNewlines)) } label: { CardButtonLabel(text: tr("Save"), primary: true) }
                    .buttonStyle(PressableStyle())
            }
        }
        .onAppear {
            guard !started else { return }
            started = true
            email = initial
        }
    }
}

private struct ProviderKeyFormView: View {
    let name: String
    let onCancel: () -> Void
    let onSave: (String) -> Void
    @State private var value = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Divider().overlay(Palette.line)
            SecureField(tr("Your {name} key", ["name": name]), text: $value)
                .textInputAutocapitalization(.never).autocorrectionDisabled()
                .padding(10).overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Palette.line))
            HStack(spacing: 10) {
                Spacer(minLength: 0)
                Button(action: onCancel) { CardButtonLabel(text: tr("Cancel"), primary: false) }.buttonStyle(PressableStyle())
                Button { onSave(value.trimmingCharacters(in: .whitespacesAndNewlines)) } label: { CardButtonLabel(text: tr("Save"), primary: true) }
                    .buttonStyle(PressableStyle()).disabled(value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
        }
    }
}

private struct ProviderEditFormView: View {
    let provider: ProviderUsage
    let catalog: [ModelItem]
    let modelsLoading: Bool
    let onCancel: () -> Void
    let onSave: ([String: Any]) -> Void
    @State private var baseUrl = ""
    @State private var key = ""
    @State private var keyless = false
    @State private var selectedModels: [String] = []
    @State private var query = ""
    @State private var started = false

    var body: some View {
        let filtered = ProviderModels.filter(catalog: catalog, selected: selectedModels, query: query)
        let customId = ProviderModels.customCandidate(query, catalog: catalog, selected: selectedModels)
        VStack(alignment: .leading, spacing: 10) {
            Divider().overlay(Palette.line)
            if provider.editableUrl == true {
                VStack(alignment: .leading, spacing: 4) {
                    Text(tr("Address")).font(.caption).foregroundStyle(Palette.inkMuted)
                    TextField("https://…", text: $baseUrl) // i18n-ignore: placeholder
                        .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                        .padding(10).overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Palette.line))
                }
            }
            if provider.kind == "anthropic" {
                Toggle(tr("No key (keyless server)"), isOn: $keyless).font(.subheadline)
                if !keyless {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(tr("Key name")).font(.caption).foregroundStyle(Palette.inkMuted)
                        TextField("MY_GATEWAY_KEY", text: Binding(get: { key }, set: { key = $0.uppercased() })) // i18n-ignore: key placeholder
                            .textInputAutocapitalization(.characters).autocorrectionDisabled()
                            .padding(10).overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Palette.line))
                    }
                }
            }
            VStack(alignment: .leading, spacing: 8) {
                Text(tr("Models shown first in the model picker")).font(.caption).foregroundStyle(Palette.inkMuted)

                if selectedModels.isEmpty {
                    Text(tr("No pinned models yet. Pick models below to show them first."))
                        .font(.caption).foregroundStyle(Palette.inkMuted)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(10)
                        .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Palette.line))
                } else {
                    VStack(spacing: 0) {
                        ForEach(Array(selectedModels.enumerated()), id: \.element) { idx, modelId in
                            let label = ProviderModels.label(for: modelId, in: catalog)
                            let showId = label != modelId
                            HStack(spacing: 8) {
                                Text("\(idx + 1)")
                                    .font(.caption2.monospacedDigit()).foregroundStyle(Palette.inkMuted)
                                    .frame(width: 18, alignment: .trailing)
                                VStack(alignment: .leading, spacing: 1) {
                                    Text(label).font(.subheadline.weight(.medium)).foregroundStyle(Palette.ink).lineLimit(1)
                                    if showId {
                                        Text(modelId).font(.caption2.monospaced()).foregroundStyle(Palette.inkMuted).lineLimit(1)
                                    }
                                }
                                Spacer(minLength: 4)
                                Button {
                                    selectedModels = ProviderModels.move(selectedModels, index: idx, delta: -1)
                                } label: {
                                    Image(systemName: "arrow.up").font(.caption)
                                        .frame(width: 26, height: 26)
                                }
                                .disabled(idx == 0)
                                .foregroundStyle(idx == 0 ? Palette.inkFaint : Palette.inkMuted)
                                .accessibilityLabel(tr("Move up"))

                                Button {
                                    selectedModels = ProviderModels.move(selectedModels, index: idx, delta: 1)
                                } label: {
                                    Image(systemName: "arrow.down").font(.caption)
                                        .frame(width: 26, height: 26)
                                }
                                .disabled(idx == selectedModels.count - 1)
                                .foregroundStyle(idx == selectedModels.count - 1 ? Palette.inkFaint : Palette.inkMuted)
                                .accessibilityLabel(tr("Move down"))

                                Button {
                                    selectedModels = ProviderModels.toggle(selectedModels, id: modelId)
                                } label: {
                                    Image(systemName: "xmark").font(.caption)
                                        .frame(width: 26, height: 26)
                                }
                                .foregroundStyle(Palette.inkMuted)
                                .accessibilityLabel(tr("Remove"))
                            }
                            .padding(.horizontal, 8).padding(.vertical, 6)
                            if idx < selectedModels.count - 1 {
                                Divider().overlay(Palette.line)
                            }
                        }
                    }
                    .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Palette.line))
                }

                SearchField(text: $query, prompt: tr("Search models, or type an ID")) {
                    if let cid = customId {
                        selectedModels = ProviderModels.addCustom(selectedModels, raw: cid)
                        query = ""
                    }
                }

                if modelsLoading && catalog.isEmpty {
                    VStack(alignment: .leading, spacing: 8) {
                        SkeletonRows(count: 4)
                    }
                    .padding(10)
                    .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Palette.line))
                } else {
                    ScrollView {
                        LazyVStack(spacing: 0) {
                            ForEach(filtered) { opt in
                                let showId = opt.label != opt.id
                                Button {
                                    selectedModels = ProviderModels.toggle(selectedModels, id: opt.id)
                                } label: {
                                    HStack(spacing: 8) {
                                        Image(systemName: "checkmark")
                                            .font(.caption.weight(.semibold))
                                            .foregroundStyle(Palette.ink)
                                            .opacity(opt.selected ? 1 : 0)
                                            .frame(width: 16)
                                        VStack(alignment: .leading, spacing: 1) {
                                            Text(opt.label, highlighting: query).font(.subheadline.weight(.medium)).foregroundStyle(Palette.ink).lineLimit(1)
                                            if showId {
                                                Text(opt.id, highlighting: query).font(.caption2.monospaced()).foregroundStyle(Palette.inkMuted).lineLimit(1)
                                            }
                                        }
                                        Spacer(minLength: 0)
                                    }
                                    .padding(.horizontal, 10).padding(.vertical, 7)
                                    .background(opt.selected ? Palette.surfaceHover : Color.clear)
                                    .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                            }
                            if let cid = customId {
                                Button {
                                    selectedModels = ProviderModels.addCustom(selectedModels, raw: cid)
                                    query = ""
                                } label: {
                                    HStack(spacing: 8) {
                                        Image(systemName: "plus").font(.caption.weight(.semibold)).foregroundStyle(Palette.ink).frame(width: 16)
                                        Text(tr("Add “{id}”", ["id": cid])).font(.subheadline.weight(.medium)).foregroundStyle(Palette.ink).lineLimit(1)
                                        Spacer(minLength: 0)
                                    }
                                    .padding(.horizontal, 10).padding(.vertical, 8)
                                    .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                            }
                            if filtered.isEmpty && customId == nil {
                                if SearchMatch.terms(query).isEmpty {
                                    Text(tr("Type a model ID above to add one."))
                                        .font(.caption).foregroundStyle(Palette.inkMuted)
                                        .frame(maxWidth: .infinity, alignment: .leading)
                                        .padding(10)
                                } else {
                                    SearchEmptyView(query: query, things: tr("models")) { query = "" }
                                }
                            }
                        }
                    }
                    .frame(maxHeight: 200)
                    .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Palette.line))
                }
            }
            HStack(spacing: 10) {
                Spacer(minLength: 0)
                Button(action: onCancel) { CardButtonLabel(text: tr("Cancel"), primary: false) }.buttonStyle(PressableStyle())
                Button {
                    onSave(ProviderMenu.editBody(baseUrl: baseUrl, key: key, keyless: keyless, models: selectedModels, provider: provider))
                } label: { CardButtonLabel(text: tr("Save"), primary: true) }
                    .buttonStyle(PressableStyle())
            }
        }
        .onAppear {
            guard !started else { return }
            started = true
            baseUrl = provider.baseUrl ?? ""
            key = provider.key ?? ""
            keyless = provider.keyless == true
            selectedModels = provider.models ?? []
        }
    }
}

/// The ⋯ of a card's menu.
private struct MoreIcon: View {
    var body: some View {
        Image(systemName: "ellipsis.circle").font(.body).foregroundStyle(Palette.inkMuted)
            .frame(minWidth: 28, minHeight: 28).contentShape(Rectangle())
    }
}

private struct ProviderStateBadge: View {
    let ready: Bool
    let limited: Bool
    var inUse = false

    var body: some View {
        if ready && !limited && inUse {
            RowBadgeView(state: .inUse)
        } else if inUse {
            // In use but out of room right now: new tasks still start here and wait (web/inuse.ts).
            HStack(spacing: 6) { plain; RowBadgeView(state: .inUse) }
        } else {
            plain
        }
    }

    private var plain: some View {
        let (text, bad): (String, Bool) = !ready ? (tr("Not ready"), true) : limited ? (tr("Limited"), true) : (tr("Ready"), false)
        return Text(text).font(.caption.weight(.semibold))
            .padding(.horizontal, 8).frame(minHeight: 20)
            .background(bad ? Palette.dangerSoft : Palette.surfaceStrong, in: Capsule())
            .foregroundStyle(bad ? Palette.danger : Palette.inkMuted)
            .fixedSize()
    }
}

private struct UsageCard: View {
    let account: AccountUsage
    /// "In use" from the server (ProvidersPage.claudeInUse); nil: an older server, the account's own `active`.
    var inUse: Bool? = nil
    /// The account switch (a task's limit row): "Use this account" and, for a rejected login, "Sign in again".
    var onUse: (() -> Void)? = nil
    var onRelogin: (() -> Void)? = nil
    var busy = false
    /// Settings › AI providers: the account's ⋯ menu (AccountMenu.items), what a pick does, and the open cap form or
    /// Sharing editor below the card. With a menu the card reads like the web's: the name, then email, org, plan, ….
    var menu: [AccountMenu.Item]? = nil
    var onMenu: ((AccountMenu.Item) -> Void)? = nil
    var below: AnyView? = nil

    var body: some View {
        let state = AccountRowState.of(account, inUse: inUse)
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                VStack(alignment: .leading, spacing: 2) {
                    if menu != nil {
                        HStack(spacing: 8) {
                            ProviderLogo(key: "claude", size: 16) // i18n-ignore: a logo key
                            Text(account.displayName).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.ink).lineLimit(1).truncationMode(.middle)
                        }
                        let sub = AccountMenu.sub(account)
                        if !sub.isEmpty { Text(sub).font(.caption).foregroundStyle(Palette.inkFaint).fixedSize(horizontal: false, vertical: true) }
                    } else {
                        HStack(spacing: 8) {
                            ProviderLogo(key: "claude", size: 16) // i18n-ignore: a logo key
                            Text(account.title).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.ink).lineLimit(1).truncationMode(.middle)
                        }
                        if let p = account.plan, !p.isEmpty { Text(p).font(.caption).foregroundStyle(Palette.inkFaint) }
                    }
                }
                Spacer(minLength: 4)
                RowBadgeView(state: state)
                // In use but out of room right now: new tasks still start here and wait (web/inuse.ts).
                if inUse == true && state != .inUse { RowBadgeView(state: .inUse) }
                if let menu, !menu.isEmpty {
                    Menu {
                        ForEach(menu, id: \.self) { item in
                            Button(role: item == .remove ? ButtonRole.destructive : nil) { onMenu?(item) } label: {
                                Text(AccountMenu.label(item, account))
                            }
                            .disabled(item.disabled)
                        }
                    } label: { MoreIcon() }
                    .accessibilityLabel(tr("More for {label}", ["label": account.displayName]))
                }
            }
            if let problem = account.problem, account.effectiveState == "problem" || account.effectiveState == "rejected" {
                Text(problem).font(.footnote).foregroundStyle(Palette.danger).fixedSize(horizontal: false, vertical: true)
            } else if account.effectiveState == "rejected" {
                Text(tr("Claude rejected its token. Sign it in again on the computer.")).font(.footnote).foregroundStyle(Palette.danger)
            }
            VStack(spacing: 10) {
                if account.usage?.noFiveHour == true {
                    UsageBar(label: tr("Week"), window: account.usage?.sevenDay)
                    Text(tr("Claude reports no 5-hour limit")).font(.caption).foregroundStyle(Palette.inkFaint)
                        .frame(maxWidth: .infinity, alignment: .leading)
                } else {
                    UsageBar(label: tr("5 hours"), window: account.usage?.fiveHour)
                    UsageBar(label: tr("Week"), window: account.usage?.sevenDay)
                }
            }
            AccountFooter(tasks: account.tasks?.count, usableAgain: state.usableAgain, checked: .some(account.checked))
            if onUse != nil || onRelogin != nil {
                HStack(spacing: 10) {
                    if let onRelogin {
                        Button(action: onRelogin) { CardButtonLabel(text: tr("Sign in again"), primary: onUse == nil) }
                            .buttonStyle(PressableStyle()).disabled(busy)
                    }
                    if let onUse {
                        Button(action: onUse) { CardButtonLabel(text: busy ? tr("Switching…") : tr("Use this account"), primary: true) }
                            .buttonStyle(PressableStyle()).disabled(busy)
                    }
                    Spacer(minLength: 0)
                }
            }
            if let below { below }
        }
        .padding(14)
        .raisedCard()
        .gesture(TapGesture().onEnded { onMenu?(.useForNew) }, including: menu?.contains(.useForNew) == true ? .all : .subviews)
        .accessibilityElement(children: onUse == nil && onRelogin == nil && menu == nil ? .combine : .contain)
    }
}

/// The usage cap of a Claude account (the web's CapForm): up to how much of each window its tasks use; empty is no cap.
private struct CapForm: View {
    let cap: AccountUsage.Cap?
    let onCancel: () -> Void
    let onSave: (Int?, Int?) -> Void
    @State private var five = ""
    @State private var week = ""
    @State private var started = false

    private var invalid: Bool { !AccountMenu.capValid(five) || !AccountMenu.capValid(week) }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Divider().overlay(Palette.line)
            Text(tr("Stop using this account at")).font(.caption).foregroundStyle(Palette.inkMuted)
            HStack(spacing: 8) {
                field($five, label: tr("5-hour cap in percent"))
                Text(tr("% of 5 h")).font(.subheadline).foregroundStyle(Palette.ink)
            }
            HStack(spacing: 8) {
                field($week, label: tr("Weekly cap in percent"))
                Text(tr("% of the week")).font(.subheadline).foregroundStyle(Palette.ink)
            }
            HStack(spacing: 10) {
                Spacer(minLength: 0)
                Button(action: onCancel) { CardButtonLabel(text: tr("Cancel"), primary: false) }.buttonStyle(PressableStyle())
                Button { onSave(AccountMenu.capValue(five), AccountMenu.capValue(week)) } label: { CardButtonLabel(text: tr("Save"), primary: true) }
                    .buttonStyle(PressableStyle()).disabled(invalid).opacity(invalid ? 0.5 : 1)
            }
            Text(tr("Empty: no cap, up to the limit")).font(.caption).foregroundStyle(Palette.inkFaint)
        }
        .onAppear {
            guard !started else { return }
            started = true
            five = cap?.fiveHour.map { String($0) } ?? ""
            week = cap?.sevenDay.map { String($0) } ?? ""
        }
    }

    private func field(_ text: Binding<String>, label: String) -> some View {
        TextField("–", text: text) // i18n-ignore: an empty value
            .keyboardType(.numberPad)
            .multilineTextAlignment(.trailing)
            .frame(width: 56)
            .padding(.horizontal, 8).frame(height: 34)
            .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(AccountMenu.capValid(text.wrappedValue) ? Palette.line : Palette.danger))
            .accessibilityLabel(label)
    }
}

/// Who owns an account and who shares it (the web's Team.tsx `Sharing`), for a Claude account and for one person's
/// account of a provider. Every change is sent at once (`onChange`); the page applies it here and saves it.
private struct SharingEditor: View {
    let shares: AccountMenu.Shares
    let people: [PersonItem]
    let name: (String) -> String
    let onChange: (AccountMenu.SharingChange) -> Void
    var onClose: (() -> Void)? = nil

    var body: some View {
        let ids = people.map(\.id)
        let others = people.filter { $0.id != shares.owner }
        VStack(alignment: .leading, spacing: 10) {
            Divider().overlay(Palette.line)
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text("\(tr("Sharing")) · \(shares.summary(ids, name: name))").font(.subheadline.weight(.semibold)).foregroundStyle(Palette.ink)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 4)
                if let onClose {
                    Button(tr("Done"), action: onClose).font(.subheadline.weight(.semibold)).buttonStyle(.borderless)
                }
            }
            HStack(spacing: 8) {
                Text(tr("Owner")).font(.caption).foregroundStyle(Palette.inkMuted)
                Spacer(minLength: 4)
                Menu {
                    ForEach(["company"] + ids, id: \.self) { o in
                        Button {
                            if let c = shares.pickOwner(o) { onChange(c) }
                        } label: {
                            if o == shares.owner { Label(name(o), systemImage: "checkmark") } else { Text(name(o)) }
                        }
                    }
                } label: {
                    HStack(spacing: 4) {
                        Text(name(shares.owner)).font(.subheadline).foregroundStyle(Palette.ink).lineLimit(1)
                        Image(systemName: "chevron.up.chevron.down").font(.caption).foregroundStyle(Palette.inkFaint)
                    }
                }
                .accessibilityLabel(tr("Owner"))
                .accessibilityValue(name(shares.owner))
            }
            Text(tr("Shared with")).font(.caption).foregroundStyle(Palette.inkMuted)
            FlowLayout(spacing: 6) {
                ShareChip(text: tr("Everyone"), on: shares.everyone) { onChange(shares.tapEveryone()) }
                if shares.owner != "company" {
                    ShareChip(text: tr("Private"), on: shares.none(ids)) { if let c = shares.tapPrivate(ids) { onChange(c) } }
                }
                ForEach(others) { p in
                    ShareChip(text: p.name, on: !shares.everyone && shares.sharedWith.contains(p.id)) { onChange(shares.toggle(p.id)) }
                }
            }
        }
    }
}

/// A chip of the Sharing editor, the look of Theme.swift's Chip.
private struct ShareChip: View {
    let text: String
    let on: Bool
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            Text(text).font(.caption.weight(.medium)).lineLimit(1)
                .padding(.horizontal, 10).frame(height: 26)
                .foregroundStyle(on ? Palette.surface : Palette.inkMuted)
                .background(on ? Palette.ink : Palette.surface, in: Capsule())
                .overlay(Capsule().strokeBorder(on ? Palette.ink : Palette.line, lineWidth: 1))
                .contentShape(Capsule())
        }
        .buttonStyle(PressableStyle())
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

private struct CardButtonLabel: View {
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

/// A task's limit row (pending "limit"): the accounts the person may use, to put one first ("Use this account"; the
/// tasks that wait on a limit go on), and for a login Claude rejected "Sign in again" (Taskdesk's automatic re-login).
struct AccountSwitchView: View {
    /// The task waits for an expired login (else for a usage limit): the lede says so.
    let login: Bool
    /// The task of the limit row: its other agents' accounts (Codex, Antigravity, …) are offered too.
    var taskId: String? = nil
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    @State private var accounts: [AccountUsage]?
    @State private var options: [ProviderUsage.SwitchOption] = []
    @State private var error: String?
    @State private var note: String?
    @State private var busy: String?

    private var shown: [AccountUsage] {
        (accounts ?? []).filter { $0.mayUse ?? true }.sorted { ($0.rank ?? Int.max) < ($1.rank ?? Int.max) }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                LazyVStack(spacing: 12) {
                    Text(login
                         ? tr("The Claude login expired. Sign it in again or use another account, then reply to go on.")
                         : tr("The Claude account hit its usage limit. Use another account and the chat goes on."))
                        .font(.footnote).foregroundStyle(Palette.inkMuted)
                        .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 4)
                    if let note {
                        Label(note, systemImage: "checkmark.circle").font(.footnote).foregroundStyle(Palette.inkMuted)
                            .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 4)
                    }
                    if let error {
                        Label(error, systemImage: "exclamationmark.circle").font(.footnote).foregroundStyle(Palette.danger)
                            .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 4)
                    }
                    if accounts == nil && error == nil {
                        VStack(alignment: .leading, spacing: 12) {
                            ProviderCardSkeleton(index: 0)
                            ProviderCardSkeleton(index: 1)
                        }
                        .padding(.top, 8)
                    } else if accounts != nil && shown.isEmpty {
                        Text(tr("No Claude account yet.")).font(.subheadline).foregroundStyle(Palette.inkFaint).padding(.top, 40)
                    }
                    ForEach(shown) { a in
                        UsageCard(account: a,
                                  onUse: a.active == true || a.effectiveState == "rejected" || a.effectiveState == "no-token" ? nil : { use(a) },
                                  onRelogin: a.accountId != nil && (a.effectiveState == "rejected" || a.effectiveState == "no-token") ? { relogin(a) } : nil,
                                  busy: busy != nil)
                    }
                    // Another agent's account: the task moves there and goes on.
                    ForEach(options) { o in
                        let logo = ModelRows.logoKey(ModelRows.Provider(id: o.agent.id, name: o.agent.name, kind: o.agent.kind, ready: o.agent.ready, agent: o.agent.agent))
                        ProviderUsageCard(provider: o.account, below: AnyView(HStack {
                            Button { useProvider(o.account) } label: { CardButtonLabel(text: busy == o.id ? tr("Switching…") : tr("Use this account"), primary: true) }
                                .buttonStyle(PressableStyle()).disabled(busy != nil)
                            Spacer(minLength: 0)
                        }), account: ProviderUsageCard.AccountRow(logo: logo, inUse: false, onPick: nil))
                    }
                }
                .padding(16)
            }
            .background(Palette.bg)
            .refreshable { await load(refresh: true) }
            .task { await load(refresh: false) }
            .navigationTitle(login ? tr("Sign in again") : tr("Switch account"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button(tr("Done")) { dismiss() } } }
        }
    }

    private func load(refresh: Bool) async {
        guard let api = store.api else { return }
        do {
            let list = try await api.accounts(refresh: refresh)
            withAnimation(.snappy) { accounts = list; error = nil }
        } catch {
            self.error = error.localizedDescription
        }
        if let taskId, let page = try? await api.providersPage() {
            let current = store.task(taskId)?.provider
            withAnimation(.snappy) { options = ProviderUsage.switchOptions(page.providers, current: current) }
        }
    }

    /// Moves the task to another agent's account (the task `model` action with the account's id); a task that waits
    /// on its limit goes on at once.
    private func useProvider(_ a: ProviderUsage) {
        guard let api = store.api, let taskId, busy == nil else { return }
        busy = a.id
        Task {
            do {
                try await api.action(taskId, "model", body: ["provider": a.id])
                _ = await store.refresh()
                busy = nil
                dismiss()
            } catch {
                busy = nil
                self.error = error.localizedDescription
            }
        }
    }

    private func use(_ a: AccountUsage) {
        guard let api = store.api, busy == nil else { return }
        busy = a.id
        Task {
            do {
                try await api.switchAccount(a)
                _ = await store.refresh()
                busy = nil
                dismiss()
            } catch {
                busy = nil
                self.error = error.localizedDescription
            }
        }
    }

    private func relogin(_ a: AccountUsage) {
        guard let api = store.api, let id = a.accountId, busy == nil else { return }
        busy = a.id
        Task {
            do {
                try await api.reloginAccount(id)
                withAnimation(.snappy) { note = tr("Taskdesk signs {name} in again by itself; its own chat shows how it goes.", ["name": a.title]); error = nil }
            } catch {
                self.error = error.localizedDescription
            }
            busy = nil
        }
    }
}

/// An account row's badge, a Claude account's and an agent's alike (AccountRowState): red when it cannot run, the
/// accent for the account in use.
private struct RowBadgeView: View {
    let state: AccountRowState

    var body: some View {
        if let b = state.badge(reset: { resetText($0) }) {
            Text(b.text).font(.caption.weight(.semibold))
                .padding(.horizontal, 8).frame(minHeight: 20)
                .background(b.bad ? Palette.dangerSoft : (b.strong ? Palette.ink : Palette.surfaceStrong), in: Capsule())
                .foregroundStyle(b.bad ? Palette.danger : (b.strong ? Palette.onInk : Palette.inkMuted))
                .fixedSize()
        }
    }
}

/// The footer line of every account row: the tasks running on it (nil: not known for this kind), when it is usable
/// again, and when it was checked (nil: not known for this kind; `.some(nil)`: not checked yet).
private struct AccountFooter: View {
    let tasks: Int?
    let usableAgain: Double?
    let checked: Date??

    var body: some View {
        if tasks != nil || usableAgain != nil || checked != nil {
            HStack(spacing: 6) {
                if let n = tasks {
                    if n > 0 {
                        Dot(tone: .ok, size: .sm)
                        Text(n == 1 ? tr("{n} chat running", ["n": n]) : tr("{n} chats running", ["n": n])).foregroundStyle(Palette.inkMuted)
                    } else {
                        Text(tr("No chat running")).foregroundStyle(Palette.inkFaint)
                    }
                }
                if let until = usableAgain {
                    if tasks != nil { Text("·").foregroundStyle(Palette.inkFaint) } // i18n-ignore: a separator
                    Text(tr("Usable again {when}", ["when": resetText(until)])).foregroundStyle(Palette.inkMuted)
                }
                Spacer()
                if let checked {
                    if let d = checked {
                        Text(tr("checked {when}", ["when": d.formatted(Date.RelativeFormatStyle(presentation: .named, locale: L10n.shared.locale))])).foregroundStyle(Palette.inkFaint)
                    } else {
                        Text(tr("not checked yet")).foregroundStyle(Palette.inkFaint)
                    }
                }
            }
            .font(.caption)
        }
    }
}

private struct UsageBar: View {
    let label: String
    let window: AccountUsage.Window?

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack(alignment: .firstTextBaseline) {
                Text(label).font(.caption.weight(.medium)).foregroundStyle(Palette.inkMuted)
                Spacer()
                if let w = window {
                    if let r = w.resetsAt, r > Date().timeIntervalSince1970 * 1000 {
                        Text(tr("resets {when}", ["when": resetText(r)])).font(.caption).foregroundStyle(Palette.inkFaint)
                    }
                    Text("\(Int(w.pct.rounded()))%").font(.caption.weight(.semibold).monospacedDigit()).foregroundStyle(w.pct >= 90 ? Palette.danger : Palette.ink)
                } else {
                    Text(tr("not checked yet")).font(.caption).foregroundStyle(Palette.inkFaint)
                }
            }
            PartProgress(value: window?.pct, tone: (window?.pct ?? 0) >= 90 ? .bad : .neutral)
        }
    }
}

/// "03:00" today, "Fri 03:00" within a week, else "21 Nov".
func resetText(_ ms: Double) -> String {
    let d = Date(timeIntervalSince1970: ms / 1000)
    let cal = Calendar.current
    if cal.isDateInToday(d) { return d.formatted(Date.FormatStyle(date: .omitted, time: .shortened).locale(L10n.shared.locale)) }
    if d.timeIntervalSinceNow < 6 * 86400 { return d.formatted(.dateTime.weekday(.abbreviated).hour().minute().locale(L10n.shared.locale)) }
    return d.formatted(.dateTime.day().month(.abbreviated).locale(L10n.shared.locale))
}

/// Loading card matching `UsageCard` / `ProviderUsageCard` (logo + name + badge, subtitle, usage bar inside `.raisedCard()`).
private struct ProviderCardSkeleton: View {
    let index: Int
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Skeleton(width: 20, height: 20, radius: 10)
                Skeleton(width: index % 2 == 0 ? 136 : 112, height: 14)
                Spacer()
                Skeleton(width: 64, height: 18, radius: 9)
            }
            Skeleton(width: index % 2 == 0 ? 156 : 124, height: 11)
            Skeleton(height: 6, radius: 3)
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .raisedCard()
        .accessibilityElement()
        .accessibilityLabel(Text(tr("Loading…")))
        .accessibilityHidden(index > 0)
    }
}
