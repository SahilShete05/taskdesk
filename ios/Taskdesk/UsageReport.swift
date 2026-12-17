import SwiftUI

/// Settings › AI cost of the web (web/Usage.tsx) on the phone: what you pay (plans + pay per use), by provider, and the
/// work per day (stacked by provider), per person (admins on a shared server: who worked when, tokens per day) and per task, from GET /api/usage (read only; admins
/// see everyone, others their own tasks). The split comes from the server (server/usagelog.ts `costSplit`). By provider
/// has the web's Pick plan for a Claude account whose plan Anthropic does not say (POST /api/usage/plan; admins, or the
/// single person outside a shared server), and a task of Per task opens it. The pure parts (`UsageReport`) are tested in UsageReportTests.swift.
struct UsageSummary: Codable {
    struct Total: Codable { var cost: Double; var paid: Double; var perUse: Double?; var subscriptions: Double?; var calls: Double; var tokens: Double? }
    struct Fee: Codable, Identifiable {
        var id: String
        var vendor: String?
        var label: String
        var owner: String?
        var plan: String?
        var planName: String?
        /// api: the vendor says so; manual: picked by hand (maybe out of date).
        var source: String?
        var setAt: Double?
        var setBy: String?
        var monthly: Double?
        var inPeriod: Double
    }
    /// `stale`: the list is older than 3 days (every refresh failed); its last prices still count, with a note.
    struct PlanList: Codable {
        /// One plan of the vendor's price list (server/fees.ts): what Pick plan offers.
        struct Plan: Codable, Identifiable { var id: String; var name: String; var monthly: Double }
        var source: String; var fetched: Double?; var error: String?; var stale: Bool?; var list: [Plan]?
    }
    /// One provider (server/usagelog.ts `ProviderCost`): `paidAs` subscription, perUse, mixed or local.
    struct Provider: Codable, Identifiable { var kind: String; var label: String; var paidAs: String; var cost: Double; var share: Double; var calls: Double?; var value: Double?; var id: String { kind } }
    /// `byPerson`: the same work per person; `tokensByPerson`: each person's tokens that day (servers before 2026-12-14
    /// send neither: then Per person keeps the share rows).
    struct Day: Codable, Identifiable { var day: String; var cost: Double; var byProvider: [String: Double]; var byPerson: [String: Double]?; var tokensByPerson: [String: Double]?; var id: String { day } }
    /// `tokens`: a person's tokens in the period (perPerson only).
    struct Share: Codable, Identifiable { var id: String; var label: String; var person: String?; var cost: Double; var share: Double; var tokens: Double? }

    struct Breakdown: Codable { var perDay: [Day]; var perPerson: [Share]; var perTask: [Share] }

    var days: Int
    var scope: String?
    var total: Total
    var fees: [Fee]?
    var feesEditable: Bool?
    var plans: [String: PlanList]?
    // Older servers have no split: the page then shows only the total.
    var providers: [Provider]?
    var perDay: [Day]?
    var perPerson: [Share]?
    var perTask: [Share]?
    var otherAgents: [String]?
    var actual: Breakdown?
    var plansPending: Bool?
    /// The vendors whose plans are still being read (server routes/usage.ts `plansLoading`): their subscriptions are
    /// missing from this answer, so their rows, the totals and the paid splits show as loading.
    var plansLoading: [String]?

    func showing(actual showActual: Bool) -> Self {
        guard let actual else { return self }
        var copy = self
        if showActual {
            copy.perDay = actual.perDay
            copy.perPerson = actual.perPerson
            copy.perTask = actual.perTask
        } else {
            copy.providers = providers?.map { p in
                var row = p
                row.cost = p.value ?? 0
                row.share = total.cost > 0 ? row.cost / total.cost : 0
                return row
            }.sorted {
                if ($0.paidAs == "local") != ($1.paidAs == "local") { return $1.paidAs == "local" }
                return $0.cost > $1.cost
            }
        }
        return copy
    }
}

/// The page's words and numbers, the same rules as web/Usage.tsx.
enum UsageReport {
    static let vendorName: [String: String] = ["claude": "Anthropic", "openai": "OpenAI", "google": "Google"]
    /// The vendor of a provider kind's plans (web `VENDOR_OF`).
    static let vendorOf: [String: String] = ["claude": "claude", "codex": "openai", "antigravity": "google"]
    /// The row of a vendor whose plans are still being read and that has no row yet (web `VENDOR_ROW`).
    static let vendorRow: [String: (kind: String, label: String)] = ["claude": ("claude", "Claude"), "openai": ("codex", "OpenAI Codex"), "google": ("antigravity", "Google Antigravity")]

    /// The vendors whose plans are still being read, in Actual cost (List price needs no plans): until they are in, their
    /// rows, the totals and everything split by what was paid show as loading instead of numbers without them.
    static func waiting(_ s: UsageSummary, actual: Bool) -> Set<String> {
        guard actual else { return [] }
        // Older servers only flag the whole lookup. Mask costs, but add no speculative provider rows.
        if s.plansLoading == nil && s.plansPending == true { return Set(vendorRow.keys) }
        return Set(s.plansLoading ?? [])
    }

    /// A provider row whose cost is not known yet.
    static func loading(_ p: UsageSummary.Provider, waiting: Set<String>) -> Bool {
        vendorOf[p.kind].map { waiting.contains($0) } ?? false
    }

    /// The vendors still being read that have no row yet: a loading row each, in the vendors' order.
    static func loadingRows(_ s: UsageSummary, waiting: Set<String>) -> [(kind: String, label: String)] {
        guard s.plansLoading != nil else { return [] }
        return ["claude", "openai", "google"].filter { v in waiting.contains(v) && !(s.providers ?? []).contains { vendorOf[$0.kind] == v } }.compactMap { vendorRow[$0] }
    }
    /// How many tasks show before "Show more".
    static let tasksFirst = 5

    static func money(_ x: Double) -> String {
        if x >= 1000 { return "$" + Int(x.rounded()).formatted(.number.locale(Locale(identifier: "en_US"))) }
        if x == x.rounded() { return "$\(Int(x))" }
        return String(format: "$%.2f", x)
    }
    static func pct(_ x: Double) -> String { "\(Int((x * 100).rounded())) %" }

    /// A day in the app's language, like the web's `toLocaleDateString(uiLocale())`.
    static func dateText(_ ms: Double) -> String {
        Date(timeIntervalSince1970: ms / 1000).formatted(Date.FormatStyle(date: .numeric, time: .omitted).locale(L10n.shared.locale))
    }

    /// The badge of a provider row.
    static func paidAs(_ p: UsageSummary.Provider) -> String {
        switch p.paidAs {
        case "perUse": return tr("Pay per use")
        case "mixed": return tr("Plan + per use")
        case "local": return tr("Local")
        default: return tr("Subscription")
        }
    }

    /// A provider's cost: Free for a local model.
    static func cost(_ p: UsageSummary.Provider) -> String { p.paidAs == "local" ? tr("Free") : money(p.cost) }

    /// The Claude row needs a plan nobody knows yet (picked on the web).
    static func planUnknown(_ s: UsageSummary, kind: String) -> Bool {
        kind == "claude" && (s.fees ?? []).contains { ($0.vendor ?? "claude") == "claude" && $0.plan == nil } && s.plans?["claude"]?.error == nil
    }

    /// The Claude accounts whose plan the person may pick here (web Usage.tsx `editable`): only where they may set plans
    /// and the price list reads, and not those whose plan Anthropic says.
    static func editable(_ s: UsageSummary) -> [UsageSummary.Fee] {
        guard s.feesEditable == true, s.plans?["claude"]?.error == nil else { return [] }
        return (s.fees ?? []).filter { ($0.vendor ?? "claude") == "claude" && $0.source != "api" }
    }

    /// A task of Per task that opens: a real task id (the demo's and the outside rows have a colon).
    static func opens(_ t: UsageSummary.Share) -> Bool { !t.id.contains(":") }

    /// What may be wrong with the plan prices (web `planNotes`): a vendor's page that can't be read, an old price list,
    /// Claude accounts without a known plan. Empty when all is well: then the page shows no note.
    static func planNotes(_ s: UsageSummary) -> [String] {
        let fees = s.fees ?? []
        let loading = waiting(s, actual: true)
        var used: [String] = []
        for f in fees where !used.contains(f.vendor ?? "claude") && !loading.contains(f.vendor ?? "claude") { used.append(f.vendor ?? "claude") }
        var notes = used.filter { s.plans?[$0]?.error != nil }.map { v in
            tr("Plan prices can't be read from {source} right now ({error}). {vendor} subscriptions don't count until an update fixes it.", ["source": s.plans?[v]?.source ?? v, "error": s.plans?[v]?.error ?? "", "vendor": vendorName[v] ?? v])
        }
        for v in used {
            guard let p = s.plans?[v], p.stale == true, let at = p.fetched else { continue }
            notes.append(tr("Prices from {date}, the pricing page could not be read ({source}). {vendor} subscriptions count at the last known prices.", ["date": dateText(at), "source": p.source, "vendor": vendorName[v] ?? v]))
        }
        if !loading.contains("claude") && planUnknown(s, kind: "claude") {
            notes.append(s.feesEditable == true
                ? tr("Anthropic doesn't tell Taskdesk the plan of some Claude accounts. Pick it for each, so the page knows what you pay.")
                : tr("Anthropic doesn't tell Taskdesk the plan of some Claude accounts. An admin can pick it here."))
        }
        return notes
    }

    /// The tasks the page lists: those that cost something, the first five unless all are shown.
    static func tasks(_ s: UsageSummary, all: Bool) -> [UsageSummary.Share] {
        let list = (s.perTask ?? []).filter { $0.cost > 0 }
        return all ? list : Array(list.prefix(tasksFirst))
    }

    /// Per person only for an admin with several people (as on the web).
    static func people(_ s: UsageSummary) -> [UsageSummary.Share] {
        s.scope == "all" && (s.perPerson ?? []).count > 1 ? s.perPerson ?? [] : []
    }

    /// Per person as who worked when (a row of days per person) when the server sends tokens per person and day;
    /// older servers send none and keep the share rows (as on the web).
    static func whoWhen(_ s: UsageSummary) -> Bool {
        !people(s).isEmpty && (s.perDay ?? []).contains { $0.tokensByPerson != nil }
    }

    /// Tokens short, like the web's compact numbers: 950, 1.2K, 12K, 3.4M, 1.2B (one decimal below 10 of a unit).
    static func tokens(_ n: Double) -> String {
        let units: [(Double, String)] = [(1e3, "K"), (1e6, "M"), (1e9, "B")]
        guard n >= 999.5 else { return String(Int(n.rounded())) }
        var i = units.lastIndex { n >= $0.0 } ?? 0
        // 999,960 is "1M", not "1000K".
        if i < units.count - 1, (n / units[i].0).rounded() >= 1000 { i += 1 }
        let v = n / units[i].0
        let one = (v * 10).rounded() / 10
        if one < 10 && one != one.rounded() {
            return String(format: "%.1f", one).replacingOccurrences(of: ".", with: L10n.shared.locale.decimalSeparator ?? ".") + units[i].1
        }
        return String(Int(v.rounded())) + units[i].1
    }

    /// The biggest day of any one person: one scale for everyone, so rows compare by eye.
    static func tokenMax(_ s: UsageSummary) -> Double {
        let m = (s.perDay ?? []).flatMap { ($0.tokensByPerson ?? [:]).values }.max() ?? 0
        return m > 0 ? m : 1
    }

    /// How strong a day's cell is (0…1): a square root keeps small days visible next to a big one, a day with any use
    /// is at least 18 %, an empty day 0 (a faint square).
    static func level(_ n: Double, max: Double) -> Double { n > 0 ? 0.18 + 0.82 * (min(n, max) / max).squareRoot() : 0 }

    /// The days a person used any tokens.
    static func activeDays(_ s: UsageSummary, _ id: String) -> Int { (s.perDay ?? []).filter { ($0.tokensByPerson?[id] ?? 0) > 0 }.count }

    /// A person's colour: theirs from people.json, else the web's calm colour for the id (web/team.ts `personColor`).
    static let personPalette = ["#6366f1", "#0ea5e9", "#10b981", "#f59e0b", "#ec4899", "#8b5cf6", "#14b8a6", "#ef4444"]
    static func personHex(_ id: String, own: String?) -> String {
        if let own, own.hasPrefix("#"), own.count == 7, UInt32(own.dropFirst(), radix: 16) != nil { return own }
        var h: UInt32 = 0
        for u in id.utf16 { h = h &* 31 &+ UInt32(u) }
        return personPalette[Int(h % UInt32(personPalette.count))]
    }

    /// "Mon 14 Dec" in the app's language (a cell's read-out).
    static func dayName(_ d: String) -> String {
        let f = DateFormatter()
        f.locale = L10n.shared.locale
        f.timeZone = TimeZone(identifier: "UTC")
        f.setLocalizedDateFormatFromTemplate("EEEdMMM")
        let p = DateFormatter()
        p.dateFormat = "yyyy-MM-dd"
        p.timeZone = TimeZone(identifier: "UTC")
        p.locale = Locale(identifier: "en_US_POSIX")
        return p.date(from: d).map { f.string(from: $0) } ?? d
    }

    /// One cell read out (the web's tip): "Mon 14 Dec · Alice: 12K tokens · $3.20 at API prices", or "…: nothing".
    static func cellText(_ d: UsageSummary.Day, _ p: UsageSummary.Share, listPrice: Bool = true) -> String {
        let n = d.tokensByPerson?[p.id] ?? 0
        return n > 0
            ? tr(listPrice ? "{day} · {person}: {tokens} tokens · {cost} at API prices" : "{day} · {person}: {tokens} tokens · {cost}", ["day": dayName(d.day), "person": p.label, "tokens": tokens(n), "cost": money(d.byPerson?[p.id] ?? 0)])
            : tr("{day} · {person}: nothing", ["day": dayName(d.day), "person": p.label])
    }

    /// A person's row read out (the web's tip on the total).
    static func personText(_ s: UsageSummary, _ p: UsageSummary.Share, listPrice: Bool = true) -> String {
        tr(listPrice ? "{tokens} tokens on {n} of {days} days · {cost} at API prices, {share} of the work" : "{tokens} tokens on {n} of {days} days · {cost}, {share} of the cost", ["tokens": Int((p.tokens ?? 0).rounded()).formatted(.number.locale(L10n.shared.locale)), "n": activeDays(s, p.id), "days": (s.perDay ?? []).count, "cost": money(p.cost), "share": pct(p.share)])
    }

    /// Today as the ledger's day (UTC), outlined in the strip.
    static func today(_ now: Date = Date()) -> String {
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd"
        f.timeZone = TimeZone(identifier: "UTC")
        f.locale = Locale(identifier: "en_US_POSIX")
        return f.string(from: now)
    }

    /// The day's split, read out for VoiceOver (the web's hover tip): "Dec 10: $3.69 · Claude $3.18 · …".
    static func dayText(_ d: UsageSummary.Day, _ s: UsageSummary) -> String {
        let parts = (s.providers ?? []).filter { (d.byProvider[$0.kind] ?? 0) > 0 }.map { "\($0.label) \(money(d.byProvider[$0.kind]!))" }
        return ([String(d.day.suffix(5)) + ": " + money(d.cost)] + parts).joined(separator: " · ")
    }

    /// `YYYY-MM` of now (UTC, like the ledger's days) and the month `by` steps away.
    static func monthOf(_ d: Date = Date()) -> String {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "UTC")!
        let m = c.dateComponents([.year, .month], from: d)
        return String(format: "%04d-%02d", m.year ?? 2026, m.month ?? 1)
    }
    static func shiftMonth(_ m: String, _ by: Int) -> String {
        let y = Int(m.prefix(4)) ?? 2026, mo = Int(m.suffix(2)) ?? 1
        let n = y * 12 + (mo - 1) + by
        return String(format: "%04d-%02d", n / 12, n % 12 + 1)
    }
}

struct UsageReportView: View {
    @EnvironmentObject var store: Store
    /// 7, 30, or 0 for a calendar month.
    @State private var days = 30
    @State private var month = UsageReport.monthOf()
    @State private var summary: UsageSummary?
    @State private var error: String?
    @State private var actual = true
    @State private var loading = true
    @State private var retry = 0
    @State private var loadID = UUID()
    @State private var allTasks = false
    private typealias U = SettingsTree.Usage

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 18) {
                Picker(tr("Period"), selection: $days) {
                    Text(tr("{n} days", ["n": 7])).tag(7)
                    Text(tr("{n} days", ["n": 30])).tag(30)
                    Text(tr("Month")).tag(0)
                }
                .pickerStyle(.segmented)
                if days == 0 { monthStepper }
                if summary?.actual != nil {
                    Picker(tr("Cost basis"), selection: $actual) {
                        Text(tr("Actual cost")).tag(true)
                        Text(tr("List price")).tag(false)
                    }
                    .pickerStyle(.segmented)
                }
                if let error {
                    Label(error, systemImage: "exclamationmark.circle").font(.footnote).foregroundStyle(Palette.danger)
                    Button(tr("Retry")) { retry += 1 }
                }
                if loading {
                    usageReportSkeleton
                } else if let s = summary {
                    content(s.showing(actual: actual))
                }
            }
            .padding(16)
        }
        .background(Palette.bg)
        .refreshable { await load() }
        .task(id: "\(days)|\(month)|\(retry)") { await load() }
        .navigationTitle(tr(SettingsTree.entry("usage").key))
        .navigationBarTitleDisplayMode(.inline)
    }

    private var monthStepper: some View {
        let now = UsageReport.monthOf()
        return HStack(spacing: 12) {
            Button { month = UsageReport.shiftMonth(month, -1) } label: { Image(systemName: "chevron.left") }
                .accessibilityLabel(tr("Previous month"))
            Text(monthName(month)).font(.subheadline.weight(.semibold)).frame(minWidth: 140)
            Button { month = UsageReport.shiftMonth(month, 1) } label: { Image(systemName: "chevron.right") }
                .accessibilityLabel(tr("Next month"))
                .disabled(month >= now)
            Spacer()
            if month != now { Button(tr("This month")) { month = now }.font(.subheadline) }
        }
        .tint(Palette.ink)
    }

    private func monthName(_ m: String) -> String {
        var c = DateComponents()
        c.year = Int(m.prefix(4)); c.month = Int(m.suffix(2)); c.day = 15
        let d = Calendar(identifier: .gregorian).date(from: c) ?? Date()
        return d.formatted(Date.FormatStyle().month(.wide).year().locale(L10n.shared.locale))
    }

    /// Layout-coupled loading skeleton for UsageReport: What you pay total + By provider rows + Per day bar chart.
    private var usageReportSkeleton: some View {
        VStack(alignment: .leading, spacing: 14) {
            ReportGroup(title: actual ? tr(U.whatYouPay) : tr("Value at API prices")) {
                VStack(alignment: .leading, spacing: 8) {
                    Skeleton(width: 140, height: 34, radius: 8)
                    Skeleton(width: 210, height: 13, radius: 4)
                }
            }
            ReportGroup(title: tr(U.byProvider)) {
                VStack(spacing: 14) {
                    ForEach(0..<3, id: \.self) { i in
                        HStack(spacing: 12) {
                            Skeleton(width: 28, height: 28, radius: 8)
                            VStack(alignment: .leading, spacing: 6) {
                                HStack {
                                    Skeleton(width: i == 1 ? 86 : 112, height: 13)
                                    Spacer()
                                    Skeleton(width: 52, height: 13)
                                }
                                Skeleton(height: 6, radius: 3)
                            }
                        }
                    }
                }
            }
            ReportGroup(title: tr(U.perDay)) {
                SkeletonBarChart(height: 120)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(tr("Loading…")))
    }

    @ViewBuilder private func content(_ s: UsageSummary) -> some View {
        let notes = actual ? UsageReport.planNotes(s) : []
        let waiting = UsageReport.waiting(s, actual: actual)
        let provisional = !waiting.isEmpty
        // Could not be read in time (the error line says so, with Retry): unknown, no longer loading.
        let stalled = provisional && error != nil
        ReportGroup(title: actual ? tr(U.whatYouPay) : tr("Value at API prices"), note: notes.isEmpty ? nil : notes.joined(separator: " ")) {
            VStack(alignment: .leading, spacing: 4) {
                if stalled {
                    Text("–").font(.largeTitle.weight(.bold)).foregroundStyle(Palette.inkMuted)
                } else if provisional {
                    Skeleton(width: 140, height: 34, radius: 8)
                } else {
                    Text(UsageReport.money(actual ? s.total.paid : s.total.cost))
                        .font(.largeTitle.weight(.bold).monospacedDigit()).foregroundStyle(Palette.ink)
                }
                if provisional {
                    if !stalled { ShimmerText(tr("Reading the subscription plans…")) }
                    Text(tr("Pay per use {perUse}", ["perUse": UsageReport.money(s.total.perUse ?? s.total.paid)]))
                        .font(.subheadline.monospacedDigit()).foregroundStyle(Palette.ink)
                } else if actual {
                    Text(tr("Plans {plans} + pay per use {perUse}", ["plans": UsageReport.money(s.total.subscriptions ?? 0), "perUse": UsageReport.money(s.total.perUse ?? s.total.paid)]))
                        .font(.subheadline.monospacedDigit()).foregroundStyle(Palette.ink)
                    if s.actual == nil {
                        Text(tr("At pay-per-token API prices this work would cost {cost}.", ["cost": UsageReport.money(s.total.cost)]))
                            .font(.subheadline).foregroundStyle(Palette.inkMuted)
                    }
                }
            }
        }
        let loadingRows = UsageReport.loadingRows(s, waiting: waiting)
        if !(s.providers ?? []).isEmpty || !loadingRows.isEmpty {
            ReportGroup(title: tr(U.byProvider)) {
                ForEach(s.providers ?? []) { p in
                    let rowLoading = UsageReport.loading(p, waiting: waiting)
                    ProviderRow(p: p, unknown: actual && !rowLoading && UsageReport.planUnknown(s, kind: p.kind), loading: rowLoading, barLoading: provisional, stalled: stalled)
                    if p.kind == "claude" && !rowLoading {
                        ForEach(UsageReport.editable(s)) { f in PlanPick(fee: f, plans: s.plans?["claude"]?.list ?? []) { await load() } }
                    }
                }
                ForEach(loadingRows, id: \.kind) { r in LoadingProviderRow(kind: r.kind, label: r.label, stalled: stalled) }
            }
        }
        if provisional {
            if !stalled {
                ReportGroup(title: tr(U.perDay)) { SkeletonBarChart(height: 120) }
                if !UsageReport.people(s).isEmpty {
                    ReportGroup(title: tr(U.perPerson)) { SkeletonRows(count: min(UsageReport.people(s).count, 4), label: tr("Reading the subscription plans…"), meta: false, leading: .circle, trailing: .value) }
                }
                if !UsageReport.tasks(s, all: false).isEmpty {
                    ReportGroup(title: tr(U.perTask)) { SkeletonRows(count: UsageReport.tasks(s, all: false).count, label: tr("Reading the subscription plans…"), meta: false, trailing: .value) }
                }
            }
        } else {
            breakdown(s)
        }
        NavigationLink { AIModelsView() } label: {
            Text(tr("Limits are on AI providers ›")).font(.subheadline).foregroundStyle(Palette.inkMuted)
        }
        if let other = s.otherAgents, !other.isEmpty {
            Text(tr("Not counted: {agents}. They report no usage.", ["agents": other.joined(separator: ", ")]))
                .font(.caption).foregroundStyle(Palette.inkFaint)
        }
    }

    /// Per day, per person and per task: in Actual cost they include the subscriptions, so they show only once all plans are in.
    @ViewBuilder private func breakdown(_ s: UsageSummary) -> some View {
        if let days = s.perDay, days.contains(where: { $0.cost > 0 }) {
            let tip = actual && s.actual != nil
                ? tr("Subscription fees are allocated by recorded usage. Fees without matching usage appear as unassigned.")
                : tr("Plans count at API prices here, so each day shows how much was done; pay per use counts as paid.")
            ReportGroup(title: tr(U.perDay), tip: tip) { DayChart(s: s, days: days) }
        }
        let people = UsageReport.people(s)
        if !people.isEmpty {
            if UsageReport.whoWhen(s) {
                // The strip's costs follow Actual cost / List price (a server without `actual` sends list prices only).
                let listPrice = !(actual && s.actual != nil)
                ReportGroup(title: tr(U.perPerson), tip: listPrice ? tr("Who worked when: the darker a day, the more tokens. On the right each person's tokens and their work at API prices.") : tr("Who worked when: the darker a day, the more tokens. On the right each person's tokens and their cost.")) {
                    PeopleDays(s: s, people: people, listPrice: listPrice)
                }
            } else {
                ReportGroup(title: tr(U.perPerson)) {
                    ForEach(people) { p in ShareRow(name: p.label, share: p.share, cost: p.cost) }
                }
            }
        }
        let tasks = UsageReport.tasks(s, all: allTasks)
        if !tasks.isEmpty {
            ReportGroup(title: tr(U.perTask)) {
                ForEach(tasks) { t in
                    let name = t.id == "k:unassigned-plan" ? tr("Unassigned subscriptions") : t.label
                    if UsageReport.opens(t) {
                        // A tapped task opens (Settings closes), as on the web and Android.
                        Button { Push.shared.openTask = t.id } label: { ShareRow(name: name, share: t.share, cost: t.cost) }
                            .buttonStyle(.plain)
                    } else {
                        ShareRow(name: name, share: t.share, cost: t.cost)
                    }
                }
                if UsageReport.tasks(s, all: true).count > UsageReport.tasksFirst {
                    Button(allTasks ? tr("Show less") : tr("Show more")) { withAnimation(.snappy) { allTasks.toggle() } }
                        .font(.subheadline).tint(Palette.inkMuted)
                }
            }
        }
    }

    private func load() async {
        guard let api = store.api else { return }
        let request = UUID()
        loadID = request
        let selectedDays = days
        let selectedMonth = days == 0 ? month : nil
        loading = true
        error = nil
        summary = nil
        do {
            let first = try await api.usage(days: selectedDays, month: selectedMonth)
            try Task.checkCancellation()
            guard request == loadID else { return }
            withAnimation(.snappy) { summary = first; loading = false }
            if first.plansPending == true {
                let complete = try await api.usage(days: selectedDays, month: selectedMonth, waitPlans: true)
                try Task.checkCancellation()
                guard request == loadID else { return }
                summary = complete
                if complete.plansPending == true { error = tr("Subscription costs are still unavailable.") }
            }
        } catch {
            if Task.isCancelled || request != loadID { return }
            loading = false
            self.error = summary == nil ? tr("Could not load the usage.") : tr("Subscription costs are still unavailable.")
        }
    }
}

private struct ReportGroup<Content: View>: View {
    let title: String
    /// Something to check (plan prices): in the warn colour.
    var note: String? = nil
    /// How to read the block, when it is not obvious: quiet.
    var tip: String? = nil
    @ViewBuilder let content: Content
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(.footnote.weight(.semibold)).foregroundStyle(Palette.inkMuted)
            VStack(alignment: .leading, spacing: 12) { content }
                .padding(12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .raisedCard()
            if let note { Label(note, systemImage: "exclamationmark.triangle").font(.caption).foregroundStyle(Palette.warn).fixedSize(horizontal: false, vertical: true) }
            if let tip { Text(tip).font(.caption).foregroundStyle(Palette.inkFaint).fixedSize(horizontal: false, vertical: true) }
        }
    }
}

/// A thin share bar in a colour.
private struct ShareBar: View {
    let share: Double
    var color: Color = Palette.inkMuted
    var body: some View {
        GeometryReader { g in
            ZStack(alignment: .leading) {
                Capsule().fill(Palette.surfaceStrong)
                Capsule().fill(color).frame(width: g.size.width * min(1, max(0, share)))
            }
        }
        .frame(height: 4)
    }
}

/// One provider: its logo, name, how it is paid and its cost; a thin bar of its share under the name. No second line.
private struct ProviderRow: View {
    let p: UsageSummary.Provider
    let unknown: Bool
    /// Its plans are still being read: its cost is not known yet.
    var loading = false
    /// Another provider's cost is not known yet, so no share is.
    var barLoading = false
    /// The plans could not be read: unknown, no shimmer.
    var stalled = false
    var body: some View {
        HStack(alignment: .center, spacing: 10) {
            ProviderLogo(key: p.kind, size: 16)
                .frame(width: 28, height: 28)
                .background(Palette.surfaceStrong, in: RoundedRectangle(cornerRadius: 7, style: .continuous))
            VStack(alignment: .leading, spacing: 6) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(p.label).font(.subheadline.weight(.medium)).foregroundStyle(Palette.ink).lineLimit(1)
                    Badge(UsageReport.paidAs(p))
                    Spacer(minLength: 4)
                    if unknown { Image(systemName: "exclamationmark.triangle").font(.caption).foregroundStyle(Palette.warn).accessibilityLabel(tr("Plan unknown")) }
                    if loading && stalled {
                        Text("–").font(.subheadline.weight(.semibold)).foregroundStyle(Palette.inkMuted)
                    } else if loading {
                        Skeleton(width: 52, height: 13)
                    } else {
                        Text(UsageReport.cost(p)).font(.subheadline.weight(.semibold).monospacedDigit()).foregroundStyle(Palette.ink)
                    }
                }
                if p.paidAs != "local" {
                    if (loading || barLoading) && !stalled { Skeleton(height: 6, radius: 3) }
                    else if !loading && !barLoading { ShareBar(share: p.share, color: Palette.provider(p.kind)) }
                }
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityValue(stalled ? tr("Subscription costs are still unavailable.") : loading || barLoading ? tr("Reading the subscription plans…") : tr("{share} of the total", ["share": UsageReport.pct(p.share)]))
    }
}

/// A provider whose plans are still being read and that has no row yet: its mark and name, the cost loading.
private struct LoadingProviderRow: View {
    let kind: String
    let label: String
    var stalled = false
    var body: some View {
        HStack(alignment: .center, spacing: 10) {
            ProviderLogo(key: kind, size: 16)
                .frame(width: 28, height: 28)
                .background(Palette.surfaceStrong, in: RoundedRectangle(cornerRadius: 7, style: .continuous))
            VStack(alignment: .leading, spacing: 6) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(label).font(.subheadline.weight(.medium)).foregroundStyle(Palette.ink).lineLimit(1)
                    Spacer(minLength: 4)
                    if stalled { Text("–").font(.subheadline.weight(.semibold)).foregroundStyle(Palette.inkMuted) } else { Skeleton(width: 52, height: 13) }
                }
                if !stalled { Skeleton(height: 6, radius: 3) }
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityValue(stalled ? tr("Subscription costs are still unavailable.") : tr("Reading the subscription plans…"))
    }
}

/// By provider › Pick plan: a Claude account's plan, picked by hand where Anthropic does not say it (web `PlanPick`).
private struct PlanPick: View {
    @EnvironmentObject var store: Store
    let fee: UsageSummary.Fee
    let plans: [UsageSummary.PlanList.Plan]
    let saved: () async -> Void
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 8) {
                Text(fee.label).font(.subheadline).foregroundStyle(Palette.inkMuted).lineLimit(1)
                Spacer(minLength: 4)
                Menu {
                    if fee.plan != nil { Button(tr("Unknown")) { Task { await pick(nil) } } }
                    ForEach(plans) { p in
                        Button(tr("{name} · {cost} a month", ["name": p.name, "cost": UsageReport.money(p.monthly)])) { Task { await pick(p.id) } }
                    }
                } label: {
                    Text(fee.planName ?? fee.plan ?? tr("Pick plan")).font(.subheadline.weight(.medium))
                }
                .disabled(plans.isEmpty)
            }
            if let error { Text(error).font(.caption).foregroundStyle(Palette.danger) }
            else if fee.plan != nil, let at = fee.setAt {
                Text(tr("Set by hand on {date}. Anthropic doesn't say which plan this account has, so it may have changed since (an upgrade or downgrade).", ["date": UsageReport.dateText(at)]))
                    .font(.caption).foregroundStyle(Palette.inkFaint).fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.leading, 38)
    }

    private func pick(_ plan: String?) async {
        guard let api = store.api else { return }
        do {
            try await api.setUsagePlan(account: fee.id, plan: plan)
            error = nil
            await saved()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

private struct ShareRow: View {
    let name: String
    let share: Double
    let cost: Double
    var body: some View {
        HStack(spacing: 10) {
            Text(name).font(.subheadline).foregroundStyle(Palette.ink).lineLimit(1)
            Spacer(minLength: 4)
            ShareBar(share: share).frame(width: 64)
            Text(UsageReport.money(cost)).font(.subheadline.weight(.semibold).monospacedDigit()).foregroundStyle(Palette.ink)
        }
        .accessibilityElement(children: .combine)
    }
}

/// One bar per day, stacked by provider (biggest at the bottom); no axis, a few day numbers under it.
private struct DayChart: View {
    let s: UsageSummary
    let days: [UsageSummary.Day]
    var body: some View {
        // 10 % headroom: the tallest day never touches the top.
        let max = (days.map(\.cost).max().flatMap { $0 > 0 ? $0 : nil } ?? 1) * 1.1
        let order = (s.providers ?? []).map(\.kind)
        let dense = days.count > 14
        HStack(alignment: .bottom, spacing: dense ? 2 : 5) {
            ForEach(Array(days.enumerated()), id: \.element.id) { i, d in
                VStack(spacing: 4) {
                    GeometryReader { g in
                        VStack(spacing: 0) {
                            Spacer(minLength: 0)
                            VStack(spacing: 1) {
                                ForEach(order.reversed().filter { (d.byProvider[$0] ?? 0) > 0 }, id: \.self) { k in
                                    Rectangle().fill(Palette.provider(k)).frame(height: g.size.height * (d.byProvider[k] ?? 0) / max)
                                }
                            }
                            .clipShape(UnevenRoundedRectangle(topLeadingRadius: 3, topTrailingRadius: 3))
                        }
                    }
                    .frame(height: 96)
                    let n = Int(d.day.suffix(2)) ?? 0
                    Text(!dense || n == 1 || n % 7 == 1 || i == days.count - 1 ? "\(n)" : " ").font(.system(size: 9).monospacedDigit()).foregroundStyle(Palette.inkFaint).lineLimit(1).fixedSize()
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(UsageReport.dayText(d, s))
            }
        }
    }
}

/// Who worked when (web `PeopleDays`): per person a line with their picture, name, tokens and work, and under it a cell
/// per day of the period in the person's colour, the stronger the more tokens that day (one scale for everyone, so rows
/// compare by eye; today outlined); the day numbers at the bottom. The phone is too narrow for the web's name column
/// beside 30 cells, so the cells get the full width. Each cell reads out its day for VoiceOver.
private struct PeopleDays: View {
    @EnvironmentObject var store: Store
    let s: UsageSummary
    let people: [UsageSummary.Share]
    /// Costs at API prices (List price), else as paid (Actual cost).
    var listPrice = true
    var body: some View {
        let days = s.perDay ?? []
        let max = UsageReport.tokenMax(s)
        let gap: CGFloat = days.count > 14 ? 2 : 3
        let today = UsageReport.today()
        VStack(alignment: .leading, spacing: 10) {
            ForEach(people) { p in
                let own = store.people[p.id]
                let hex = p.id == "unknown" ? nil : UsageReport.personHex(p.id, own: own?.color)
                let color = Color(personHex: hex) ?? Palette.inkMuted
                VStack(alignment: .leading, spacing: 5) {
                    HStack(spacing: 8) {
                        PersonAvatar(person: PersonItem(id: p.id, name: p.label, color: hex, avatar: own?.avatar), size: 20)
                        Text(p.label).font(.subheadline).foregroundStyle(Palette.ink).lineLimit(1)
                        Spacer(minLength: 4)
                        Text(UsageReport.tokens(p.tokens ?? 0)).font(.subheadline.weight(.semibold).monospacedDigit()).foregroundStyle(Palette.ink)
                        Text(UsageReport.money(p.cost)).font(.caption.monospacedDigit()).foregroundStyle(Palette.inkFaint)
                    }
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(p.label)
                    .accessibilityValue(UsageReport.personText(s, p, listPrice: listPrice))
                    HStack(spacing: gap) {
                        ForEach(days) { d in
                            let n = d.tokensByPerson?[p.id] ?? 0
                            RoundedRectangle(cornerRadius: 3, style: .continuous)
                                .fill(n > 0 ? color.opacity(UsageReport.level(n, max: max)) : Palette.surfaceStrong)
                                .overlay {
                                    if d.day == today { RoundedRectangle(cornerRadius: 3, style: .continuous).strokeBorder(Palette.inkFaint, lineWidth: 1) }
                                }
                                .frame(maxWidth: .infinity)
                                .frame(height: 16)
                                .accessibilityElement()
                                .accessibilityLabel(UsageReport.cellText(d, p, listPrice: listPrice))
                        }
                    }
                }
            }
            // The day numbers, as under Per day (a few when the month is dense).
            HStack(spacing: gap) {
                ForEach(Array(days.enumerated()), id: \.element.id) { i, d in
                    let n = Int(d.day.suffix(2)) ?? 0
                    Text(days.count <= 14 || n == 1 || n % 7 == 1 || i == days.count - 1 ? "\(n)" : " ")
                        .font(.system(size: 9).monospacedDigit()).foregroundStyle(Palette.inkFaint).lineLimit(1).fixedSize()
                        .frame(maxWidth: .infinity)
                }
            }
            .padding(.top, -4)
            .accessibilityHidden(true)
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(tr("Tokens per person and day"))
    }
}
