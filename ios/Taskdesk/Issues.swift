import SwiftUI

/// The To-dos tab (docs/todos.md, the web's To-dos page in web/Issues.tsx): things people do, in the person's style
/// (`todoStyle`, Settings › To-dos). Simple, the default: a plain checklist by due date (`dueSections`), a circle
/// ticks it. Advanced: the issue tracker like the web's, the board one lane at a time (Todo · I do it · Done, web/issues.ts
/// laneOf; Done shows the last 14 days) or the list by status. Group chips, search, Mine · Everyone only with several
/// people (`whoShown`); a tap opens the to-do, a swipe marks it done. What agents do (a task's own issue) never shows
/// (`forPeople`). Same words and rules as web/issues.ts.
enum IssueRules {
    static let statuses = ["backlog", "todo", "progress", "review", "done", "canceled"]
    static let names = ["backlog": "Backlog", "todo": "To do", "progress": "Doing", "review": "To check", "done": "Done", "canceled": "Won't do"]
    static let priorities = ["No priority", "Urgent", "High", "Medium", "Low"]
    /// The list's sections: active work first (web/issues.ts LIST_ORDER); Done and Canceled fold below.
    static let open = ["progress", "review", "todo", "backlog"]
    /// A status's name in the app's language (the English in `names` is the key).
    static func name(_ s: String) -> String { names[s].map { tr($0) } ?? s.capitalized }
    static func closed(_ i: Issue) -> Bool { i.status == "done" || i.status == "canceled" }

    /// Urgent first by priority (none last), then the manual order, newest first (web/issues.ts byPriority).
    static func byPriority(_ a: Issue, _ b: Issue) -> Bool {
        let p = { (x: Issue) in x.priority == 0 ? 5 : x.priority }
        if p(a) != p(b) { return p(a) < p(b) }
        if (a.order ?? 0) != (b.order ?? 0) { return (a.order ?? 0) < (b.order ?? 0) }
        return a.at > b.at
    }

    /// Search: every word in the key, the title, the notes or a label (web/issues.ts matches).
    static func matches(_ i: Issue, _ q: String) -> Bool {
        let words = q.lowercased().split(whereSeparator: \.isWhitespace)
        if words.isEmpty { return true }
        let hay = "\(i.key) \(i.text) \(i.notes ?? "") \(i.labels.joined(separator: " "))".lowercased()
        return words.allSatisfy { hay.contains($0) }
    }

    /// The board's lanes (web/issues.ts LANES): Todo, I do it, Done. To-dos are things people do: no agents' lane.
    enum Lane: String, CaseIterable, Identifiable {
        case backlog, people, done
        var id: String { rawValue }
        var name: String { switch self { case .backlog: tr("Todo"); case .people: tr("I do it"); case .done: tr("Done") } }
    }

    /// The board's lane of an issue (web/issues.ts laneOf): Done (also canceled), Backlog (nobody does it yet), else the
    /// people's lane (a person does it).
    static func lane(_ i: Issue) -> Lane {
        if closed(i) { return .done }
        if i.assignee == nil || i.assignee == "" { return .backlog }
        return .people
    }

    /// The lanes the board shows (web/issues.ts boardLaneIds, web/issues.cases.json "lanes"): with several people Mine
    /// has no Todo lane, since what nobody does yet is never mine; alone, every lane.
    static func boardLanes(who: Who, team: Bool) -> [Lane] { team && who == .mine ? [.people, .done] : Lane.allCases }
    /// The people's lane's name (web/issues.ts peopleLaneName): "We do it" with several people under Everyone (it holds
    /// the whole team's), else "I do it". English; translated where shown.
    static func peopleLaneName(who: Who, team: Bool) -> String { team && who != .mine ? "We do it" : "I do it" } // i18n-ignore
    /// A lane's name as shown under the filter.
    static func laneName(_ l: Lane, who: Who, team: Bool) -> String { l == .people ? tr(peopleLaneName(who: who, team: team)) : l.name }

    /// Whether a to-do shows on the To-dos tab at all: never the issues agents do, each task's own (web/issues.ts forPeople).
    static func forPeople(_ i: Issue) -> Bool { i.assignee != "agent" }

    /// The filter, the same words as the task lists (web/issues.ts WHO): Mine (the default: what I do myself) or
    /// Everyone (the whole team's list with what nobody does yet). Shown only with several people. Kept on this device.
    enum Who: String, CaseIterable, Identifiable {
        case mine, all
        var id: String { rawValue }
        var name: String { switch self { case .mine: tr("Mine"); case .all: tr("Everyone") } }
    }
    /// A saved filter read back; anything else is Mine (also the old Agents filter; web/issues.ts cleanWho).
    static func cleanWho(_ v: String?) -> Who { v == Who.all.rawValue ? .all : .mine }
    /// Mine · Everyone shows only when more than one person is on this server (web/issues.ts whoShown).
    static func whoShown(people: Int) -> Bool { people > 1 }
    /// Whether a to-do shows under the filter (web/issues.ts shownFor): never what agents do; alone (`team` false)
    /// everything; Everyone everything; Mine what I do, and in the simple list also what nobody does yet.
    static func shown(_ i: Issue, who: Who, me: String, team: Bool, simple: Bool) -> Bool {
        if !forPeople(i) { return false }
        if !team || who == .all { return true }
        return i.assignee == me || (simple && (i.assignee ?? "").isEmpty)
    }

    /// The To-dos tab's style (the person's `todoStyle`, web/issues.ts todoStyleOf): simple unless "advanced" was picked.
    static func simpleStyle(_ v: String?) -> Bool { v != "advanced" }

    /// The simple list's order inside a section (web/todos.ts byDue): earliest due first, then the ones without a date,
    /// newest first.
    static func byDue(_ a: Issue, _ b: Issue) -> Bool {
        switch (a.due.flatMap(TodoRules.date), b.due.flatMap(TodoRules.date)) {
        case let (x?, y?): return x == y ? a.at > b.at : x < y
        case (.some, nil): return true
        case (nil, .some): return false
        default: return a.at > b.at
        }
    }

    /// The simple list's sections (web/issues.ts dueSections): open to-dos by due date (Overdue, Today, Next 7 days,
    /// Later, No date), soonest first inside, only the sections with something in them.
    static func dueSections(_ items: [Issue], now: Date = Date()) -> [(bucket: String, items: [Issue])] {
        let open = items.filter { !closed($0) }
        return TodoRules.buckets.map { b in (bucket: b, items: open.filter { TodoRules.bucket($0.due, now: now) == b }.sorted(by: byDue)) }
            .filter { !$0.items.isEmpty }
    }

    /// The simple list names who does a to-do only when one on screen is someone else's (web/issues.ts othersShown).
    static func othersShown(_ items: [Issue], me: String) -> Bool { items.contains { ($0.assignee ?? "").isEmpty == false && $0.assignee != me } }

    /// The manual order (smaller first), then newest first (web/Issues.tsx `manual`).
    static func manual(_ a: Issue, _ b: Issue) -> Bool {
        if (a.order ?? 0) != (b.order ?? 0) { return (a.order ?? 0) < (b.order ?? 0) }
        return a.at > b.at
    }

    /// Last done first (web/issues.ts byDone).
    static func byDone(_ a: Issue, _ b: Issue) -> Bool { (a.doneAt ?? a.updatedAt) > (b.doneAt ?? b.updatedAt) }

    /// How to-dos are ordered, like Linear's Display › Ordering (web/issues.ts ORDER_FIELDS, `orderSorter`); Priority by
    /// default. Each has fixed tie-breakers; the direction flips only the first key, no priority and no date stay last.
    enum OrderBy: String, CaseIterable, Identifiable {
        case priority, due, updated, created, status, title, manual
        var id: String { rawValue }
        var name: String { switch self { case .priority: tr("Priority"); case .due: tr("Due date"); case .updated: tr("Last updated"); case .created: tr("Last created"); case .status: tr("Status"); case .title: tr("Title"); case .manual: tr("Manual") } }
        var icon: String { switch self { case .priority: "chart.bar"; case .due: "calendar"; case .updated: "clock.arrow.circlepath"; case .created: "plus.circle"; case .status: "circle.lefthalf.filled"; case .title: "textformat"; case .manual: "hand.draw" } }
        /// Manual has no direction (Linear's rule).
        var hasDirection: Bool { self != .manual }
        /// web/issues.ts TIE_BREAKERS.
        var keys: [OrderBy] {
            switch self {
            case .priority: [.priority, .due, .updated]
            case .due: [.due, .priority, .updated]
            case .updated: [.updated, .priority]
            case .created: [.created, .priority]
            case .status: [.status, .priority, .due]
            case .title: [.title, .priority]
            case .manual: [.manual]
            }
        }
    }

    private static let statusRank = ["progress": 0, "review": 1, "todo": 2, "backlog": 3, "done": 4, "canceled": 5]
    private static func missing(_ f: OrderBy, _ x: Issue) -> Bool { f == .priority ? x.priority == 0 : f == .due ? (x.due ?? "").isEmpty : false }
    private static func sign<T: Comparable>(_ a: T, _ b: T) -> Int { a < b ? -1 : a > b ? 1 : 0 }
    /// A due date as it sorts: a day without a time is due at `TodoRules.dayTime` (9:00), so it sorts there (#1440).
    private static func dueKey(_ due: String) -> String {
        due.isEmpty || TodoRules.hasTime(due) ? due : due + String(format: "T%02d:%02d", TodoRules.dayTime.0, TodoRules.dayTime.1)
    }
    /// One key in its natural order (urgent first, soonest first, newest first, A to Z, doing first, your order).
    private static func field(_ f: OrderBy, _ a: Issue, _ b: Issue) -> Int {
        switch f {
        case .priority: return sign(a.priority, b.priority)
        case .due: return sign(dueKey(a.due ?? ""), dueKey(b.due ?? ""))
        case .updated: return sign(b.updatedAt, a.updatedAt)
        case .created: return sign(b.at, a.at)
        case .title:
            switch a.text.compare(b.text, options: [.caseInsensitive, .diacriticInsensitive, .numeric]) { case .orderedAscending: return -1; case .orderedDescending: return 1; default: return 0 }
        case .status: return sign(statusRank[a.status] ?? 9, statusRank[b.status] ?? 9)
        case .manual: return sign(a.order ?? 0, b.order ?? 0)
        }
    }

    /// The compare of an ordering and its direction (web/issues.ts `orderSorter`): its tie-breakers, then the manual
    /// order, then newest.
    static func sorter(_ o: OrderBy, desc: Bool = false) -> (Issue, Issue) -> Bool {
        { a, b in
            for (n, k) in o.keys.enumerated() {
                let ma = missing(k, a), mb = missing(k, b)
                if ma != mb { return mb }
                if ma { continue }
                let c = field(k, a, b)
                if c != 0 { return (n == 0 && desc && o.hasDirection ? -c : c) < 0 }
            }
            return manual(a, b)
        }
    }

    /// Inside a group: open ones by `cmp`, done and "won't do" after them, last done first (web/issues.ts doneLast).
    static func doneLast(_ cmp: @escaping (Issue, Issue) -> Bool) -> (Issue, Issue) -> Bool {
        { a, b in
            let ca = closed(a), cb = closed(b)
            if ca != cb { return cb }
            return ca ? byDone(a, b) : cmp(a, b)
        }
    }

    /// A lane's issues: Done last done first, the others in the chosen ordering (Priority by default).
    static func inLane(_ lane: Lane, _ all: [Issue], order: OrderBy = .priority, desc: Bool = false) -> [Issue] {
        let items = all.filter { self.lane($0) == lane }
        return lane == .done ? items.sorted(by: byDone) : items.sorted(by: sorter(order, desc: desc))
    }

    /// How long done ones stay (Settings › To-dos › Show done ones, the person's `doneWindow`; web/issues.ts DONE_WINDOWS):
    /// id, length, its name and the "Show older" button's way back.
    static let doneWindows: [(id: String, ms: Double, name: String, only: String)] = [
        ("1d", 86_400_000, "Last day", "Only the last day"), // i18n-ignore: tr() where shown
        ("7d", 7 * 86_400_000, "Last 7 days", "Only the last 7 days"), // i18n-ignore: tr() where shown
        ("14d", 14 * 86_400_000, "Last 14 days", "Only the last 14 days"), // i18n-ignore: tr() where shown
        ("all", .infinity, "All", "All"), // i18n-ignore: tr() where shown
    ]
    /// The saved window; anything unknown (or an older server) is 14 days (web/issues.ts doneWindowOf).
    static func doneWindow(_ v: String?) -> (id: String, ms: Double, name: String, only: String) {
        doneWindows.first { $0.id == v } ?? doneWindows[2]
    }
    /// Done shows the last 14 days (or the person's window) unless "Show older" (web/Issues.tsx recentDone).
    static func recentDone(_ i: Issue, now: Double = Date().timeIntervalSince1970 * 1000, windowMs: Double = 14 * 86_400_000) -> Bool { now - (i.doneAt ?? i.updatedAt) < windowMs }
    /// Open ones always; done and won't do for 14 days or the window (web/issues.ts recentEnough).
    static func recentEnough(_ i: Issue, now: Double = Date().timeIntervalSince1970 * 1000, windowMs: Double = 14 * 86_400_000) -> Bool { !closed(i) || recentDone(i, now: now, windowMs: windowMs) }
    /// The group chips under the filter (web/issues.ts mineGroupIds, web/issues.cases.json "mineGroups"): with several
    /// people Mine offers only the groups with a to-do of mine on screen (open, or done within the window; "none" for one
    /// without a group), so a group only someone else's to-dos use never shows; Everyone, or alone, every group (nil).
    static func mineGroupIds(_ items: [Issue], who: Who, me: String, team: Bool, simple: Bool, now: Double = Date().timeIntervalSince1970 * 1000, windowMs: Double) -> Set<String>? {
        guard team && who == .mine else { return nil }
        return Set(items.filter { shown($0, who: who, me: me, team: team, simple: simple) && recentEnough($0, now: now, windowMs: windowMs) }
            .map { ($0.group ?? "").isEmpty ? "none" : $0.group! })
    }

    /// Display › Grouping (web/issues.ts GROUPINGS): the list's sections and the board's columns, saved per layout. On
    /// the board "Who does it" is its classic lanes; the board has no "No grouping".
    enum GroupBy: String, CaseIterable, Identifiable {
        case status, who, priority, label, group, none
        var id: String { rawValue }
        var name: String { switch self { case .status: tr("Status"); case .who: tr("Who does it"); case .priority: tr("Priority"); case .label: tr("Label"); case .group: tr("Group"); case .none: tr("No grouping") } }
        /// The groupings a layout offers.
        static func forLayout(board: Bool) -> [GroupBy] { allCases.filter { !board || $0 != .none } }
        /// The default of a layout: the list by status, the board by who does it (its lanes).
        static func defaultFor(board: Bool) -> GroupBy { board ? .who : .status }
        /// Every column always shows on the board (web/issues.ts FIXED_KEYS).
        var fixed: Bool { self == .status || self == .priority }
    }

    static let noLabel = "\u{0}none"
    /// What a grouping needs: who I am, the people and groups in their order, the known labels.
    struct GroupCtx { var me: String; var people: [String]; var groups: [String]; var labels: [String] }

    /// The keys an issue falls under (web/issues.ts groupKeys): a label grouping gives one per label, `noLabel` without.
    static func groupKeys(_ i: Issue, _ by: GroupBy) -> [String] {
        switch by {
        case .status: return [i.status]
        case .priority: return [String(i.priority)]
        case .who: return [i.assignee ?? ""]
        case .group: return [i.group ?? ""]
        case .label:
            if i.labels.isEmpty { return [noLabel] }
            var seen: [String] = []
            for l in i.labels.map({ $0.lowercased() }) where !seen.contains(l) { seen.append(l) }
            return seen
        case .none: return ["all"]
        }
    }

    private static func unique(_ xs: [String]) -> [String] { var out: [String] = []; for x in xs where !out.contains(x) { out.append(x) }; return out }
    private static func keyOrder(_ by: GroupBy, _ ctx: GroupCtx, _ seen: [String]) -> [String] {
        switch by {
        case .status: return ["progress", "review", "todo", "backlog", "done", "canceled"]
        case .priority: return ["1", "2", "3", "4", "0"]
        case .who: return unique(["agent", ctx.me] + ctx.people + seen.filter { !$0.isEmpty }) + [""]
        case .group: return unique(ctx.groups + seen.filter { !$0.isEmpty }) + [""]
        case .label:
            let all = unique(ctx.labels.map { $0.lowercased() } + seen.filter { $0 != noLabel })
            // The web's localeCompare(…, { sensitivity: 'base', numeric: true }): case and accents do not matter.
            return all.sorted { $0.compare($1, options: [.caseInsensitive, .diacriticInsensitive, .numeric]) == .orderedAscending } + [noLabel]
        case .none: return ["all"]
        }
    }

    /// The groups in the grouping's order, each sorted by `cmp` (Done and Won't do under status: last done first).
    /// Empty groups only with `empty` (none: always its one group).
    static func groupIssues(_ items: [Issue], _ by: GroupBy, _ ctx: GroupCtx, _ cmp: @escaping (Issue, Issue) -> Bool, empty: Bool = false) -> [(key: String, items: [Issue])] {
        var map: [String: [Issue]] = [:]
        var seen: [String] = []
        for i in items { for k in groupKeys(i, by) { if map[k] == nil { seen.append(k) }; map[k, default: []].append(i) } }
        return keyOrder(by, ctx, seen).map { k in
            (key: k, items: (map[k] ?? []).sorted(by: by == .status && (k == "done" || k == "canceled") ? byDone : cmp))
        }.filter { !$0.items.isEmpty || empty || by == .none }
    }

    /// A group's name (a label keeps its own case).
    static func groupName(_ by: GroupBy, _ key: String, _ list: IssueList?) -> String {
        switch by {
        case .status: return name(key)
        case .priority: return tr(priorities[Int(key) ?? 0])
        case .who:
            if key.isEmpty { return tr("Nobody yet") }
            if key == list?.me { return tr("You") }
            return list?.people.first { $0.id == key }?.name ?? key
        case .group: return list?.groups.first { $0.id == key }?.name ?? tr("No group")
        case .label:
            if key == noLabel { return tr("No label") }
            return list?.labels.first { $0.name.lowercased() == key }?.name ?? list?.issues.flatMap(\.labels).first { $0.lowercased() == key } ?? key
        case .none: return tr("To-dos")
        }
    }

    /// What a move into a lane changes (web/issues.ts dropInto).
    static func moveInto(_ lane: Lane, _ i: Issue, me: String) -> [String: Any] {
        switch lane {
        case .done: return ["status": "done"]
        case .backlog: return ["status": "backlog", "assignee": NSNull()]
        case .people:
            let keep = ["backlog", "done", "canceled"].contains(i.status) ? "todo" : i.status
            let who = i.assignee.flatMap { $0 == "agent" || $0.isEmpty ? nil : $0 } ?? me
            return ["status": keep, "assignee": who]
        }
    }


    static func statusColor(_ s: String) -> Color {
        switch s {
        case "progress": return Color(hex: 0xB45309, dark: 0xF59E0B)
        case "review": return Color(hex: 0x2563EB, dark: 0x60A5FA)
        case "done": return Color(hex: 0x16A34A, dark: 0x4ADE80)
        default: return Palette.inkFaint
        }
    }

}

extension Store {
    /// Loads the issue list; a server without the tracker (404, or a phone listener that refuses it) hides the tab.
    /// Always the whole list (no ETag sent): after an edit the list on screen may hold a local change the server did
    /// not take. Its ETag goes to the list poll (Store.loadAlongside).
    func loadIssues() async {
        guard let api else { return }
        do {
            let r = try await api.issues(etag: nil)
            issuesEtag = r.etag
            if let l = r.value, l != issueList { issueList = l }
        } catch APIError.http(let code, _) where code == 404 || code == 403 {
            issuesEtag = nil
            if issueList != nil { issueList = nil }
        } catch {
            // Offline or slow: keep what was there.
        }
    }

    /// The live task an agent does this to-do in: in the list and not archived.
    func agentTask(of i: Issue) -> TaskItem? { i.agentTask.flatMap { task($0) }.flatMap { $0.status == "archived" ? nil : $0 } }

    /// "Let an agent do it" (web/Todos.tsx): a new task does the to-do and ticks it when done; the to-do stays the
    /// person's. `note`: changed notes along with it. Returns the new task's id to open.
    func handIssueToAgent(_ i: Issue, note: String? = nil) async -> String? {
        guard let api else { return nil }
        do {
            let t = try await api.todoTask(["id": i.id], note: note)
            await refresh()
            return t.id
        } catch {
            notice = error.localizedDescription
            await loadIssues()
            return nil
        }
    }

    var issueGroups: [IssueGroup] { issueList?.groups ?? [] }
    func issueGroup(_ id: String?) -> IssueGroup? { issueGroups.first { $0.id == id } }
    func labelColor(_ name: String) -> Color { Color(personHex: issueList?.labels.first { $0.name == name }?.color ?? "") ?? Palette.inkFaint }
    /// "You", a teammate's name or "Nobody yet".
    func assigneeName(_ a: String?) -> String {
        guard let a, !a.isEmpty else { return tr("Nobody yet") }
        if a == issueList?.me { return tr("You") }
        return issueList?.people.first { $0.id == a }?.name ?? a
    }

    func editIssue(_ i: Issue, _ fields: [String: Any]) async -> Bool {
        guard let api else { return false }
        // Shown at once; the reload brings the server's version.
        if var l = issueList, let n = l.issues.firstIndex(where: { $0.id == i.id }) {
            if let s = fields["status"] as? String { l.issues[n].status = s; if s == "done" { l.issues[n].doneAt = Date().timeIntervalSince1970 * 1000 } }
            if let t = fields["title"] as? String { l.issues[n].text = t }
            if let p = fields["priority"] as? Int { l.issues[n].priority = p }
            if fields.keys.contains("assignee") { l.issues[n].assignee = fields["assignee"] as? String }
            if let x = fields["notes"] as? String { l.issues[n].notes = x }
            if fields.keys.contains("group") { l.issues[n].group = fields["group"] as? String }
            if let x = fields["labels"] as? [String] { l.issues[n].labels = x }
            if fields.keys.contains("due") { l.issues[n].due = fields["due"] as? String }
            l.issues[n].updatedAt = Date().timeIntervalSince1970 * 1000
            issueList = l
        }
        do {
            // By id like the web: a key changes when the issue moves to another group.
            try await api.editIssue(i.id, fields)
            await loadIssues()
            return true
        } catch {
            notice = error.localizedDescription
            await loadIssues()
            return false
        }
    }

    func addIssue(_ fields: [String: Any]) async -> Issue? {
        guard let api else { return nil }
        do {
            let i = try await api.addIssue(fields)
            await loadIssues()
            return i
        } catch {
            notice = error.localizedDescription
            return nil
        }
    }

    /// The To-dos tab's style, the person's own setting (GET /api/settings/personal `todoStyle`): simple unless
    /// "advanced" (also before the settings are read, and on an older server).
    var todoSimple: Bool { IssueRules.simpleStyle(personal?.todoStyle) }
}

/// The To-dos tab's page: the simple checklist (default), or the advanced list. Like Linear's phone app it has no
/// board: one list in sections by the grouping, "Who does it" by default (I do it, Todo, Done folded; web/issues.ts boardLaneIds).
struct IssuesView: View {
    @EnvironmentObject var store: Store
    /// Opens a task (the one a done card's to-do came from).
    let openTask: (String) -> Void
    /// Mine · Everyone (web/issues.ts WHO), shown only with several people; this device remembers it.
    @AppStorage("issueWho") private var whoRaw = IssueRules.Who.mine.rawValue
    @AppStorage("issueGroupFilter") private var groupFilter = "all"
    /// How open to-dos are ordered (Linear's Display › Ordering; web/issues.ts ORDERINGS): Priority by default.
    @AppStorage("issueOrderBy") private var orderRaw = IssueRules.OrderBy.priority.rawValue
    @AppStorage("issueOrderDesc") private var desc = false
    /// Display › Grouping: the list's sections, "Who does it" by default (the board's lanes as sections); this device remembers it.
    @AppStorage("issueGrouping") private var groupRaw = IssueRules.GroupBy.who.rawValue
    @State private var query = ""
    @State private var editing: Issue?
    @State private var adding = false
    @State private var showDone = false
    @State private var showOlder = false
    /// How long done ones show (Settings › To-dos › Show done ones; 14 days before the settings are read).
    private var doneWindow: (id: String, ms: Double, name: String, only: String) { IssueRules.doneWindow(store.personal?.doneWindow) }
    /// Ticked in the simple list a moment ago: struck through in their place for 3 s, then down to Done (web/Issues.tsx
    /// `justDone`).
    @State private var justDone: Set<String> = []

    private var me: String { store.issueList?.me ?? "me" }
    private var simple: Bool { store.todoSimple }
    /// Several people on this server: Mine · Everyone shows (web/issues.ts whoShown).
    private var team: Bool { IssueRules.whoShown(people: store.issueList?.people.count ?? 0) }
    private var who: IssueRules.Who { IssueRules.cleanWho(whoRaw) }
    /// The lanes shown as sections under the filter (Mine has no Todo lane with several people).
    private var shownLanes: [IssueRules.Lane] { IssueRules.boardLanes(who: who, team: team) }
    private var orderBy: IssueRules.OrderBy { IssueRules.OrderBy(rawValue: orderRaw) ?? .priority }
    private var groupBy: IssueRules.GroupBy { IssueRules.GroupBy(rawValue: groupRaw) ?? .who }
    private var ctx: IssueRules.GroupCtx {
        let l = store.issueList
        return .init(me: l?.me ?? "me", people: l?.people.map(\.id) ?? [], groups: l?.groups.map(\.id) ?? [], labels: l?.labels.map(\.name) ?? [])
    }
    private var cmp: (Issue, Issue) -> Bool { IssueRules.sorter(orderBy, desc: desc) }
    private var isDefault: Bool { orderBy == .priority && !desc && groupBy == .who }
    /// What the filter and the search show, before the group chip (web/Issues.tsx `scoped`).
    private var scoped: [Issue] {
        guard let l = store.issueList else { return [] }
        let (who, team, simple) = (who, team, simple)
        return l.issues.filter { i in IssueRules.shown(i, who: who, me: l.me, team: team, simple: simple) && IssueRules.matches(i, query) }
    }
    /// The group chips: under Mine with several people only the groups with a to-do of mine on screen, Done counted while
    /// it shows (web/Issues.tsx `tabs`); else every group.
    private var chipGroups: [IssueGroup] {
        let ids = IssueRules.mineGroupIds(scoped, who: who, me: me, team: team, simple: simple, windowMs: !simple && showOlder ? .infinity : doneWindow.ms)
        return store.issueGroups.filter { ids?.contains($0.id) ?? true }
    }
    private var shown: [Issue] {
        let all = scoped
        return groupFilter == "all" ? all : all.filter { $0.group == groupFilter }
    }

    /// Layout-coupled loading skeleton for To-dos: matches `SimpleIssueRow` (checkbox + title + due/group) or `IssueRow` (priority + title + key/meta) in sections.
    @ViewBuilder private var issueListSkeleton: some View {
        let widths: [CGFloat] = [0.68, 0.54, 0.78, 0.60, 0.72]
        ForEach(0..<2, id: \.self) { sec in
            Section {
                ForEach(0..<(sec == 0 ? 3 : 2), id: \.self) { i in
                    let idx = sec * 3 + i
                    HStack(alignment: .top, spacing: 10) {
                        if simple {
                            Skeleton(width: 20, height: 20, radius: 10)
                        } else {
                            Skeleton(width: 16, height: 16, radius: 4).padding(.top, 2)
                        }
                        VStack(alignment: .leading, spacing: 6) {
                            GeometryReader { g in
                                Skeleton(width: g.size.width * widths[idx % widths.count], height: 14)
                            }
                            .frame(height: 14)
                            HStack(spacing: 8) {
                                if !simple { Skeleton(width: 44, height: 10, radius: 4) }
                                Skeleton(width: 54, height: 10, radius: 4)
                                Skeleton(width: 68, height: 10, radius: 4)
                            }
                        }
                        Spacer(minLength: 0)
                    }
                    .padding(.vertical, 6)
                    .padding(.horizontal, 12)
                    .background(Palette.surface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Palette.line, lineWidth: 0.5))
                    .listRowInsets(EdgeInsets(top: 0, leading: 16, bottom: 0, trailing: 16))
                    .listRowBackground(Color.clear)
                    .listRowSeparator(.hidden)
                    .accessibilityElement()
                    .accessibilityLabel(Text(tr("Loading…")))
                    .accessibilityHidden(idx > 0)
                }
            } header: {
                Skeleton(width: sec == 0 ? 78 : 96, height: 12, radius: 4)
            }
        }
    }

    var body: some View {
        let all = shown
        List {
            Section {
                if !chipGroups.isEmpty {
                    groupChips.listRowInsets(EdgeInsets()).listRowBackground(Color.clear).listRowSeparator(.hidden)
                }
            }
            if store.issueList == nil { issueListSkeleton }
            else if simple { simpleSections(all) } else if groupBy == .who { whoSections(all) } else { listSections(all) }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .background(Palette.bg)
        .listRowSpacing(8)
        .resettableSearchable(text: $query, prompt: tr("Search to-dos"))
        .refreshable { await store.refresh() }
        .navigationTitle(tr("To-dos"))
        .onChange(of: groupRaw) { _, _ in showOlder = false }
        // A picked group whose chip is gone (e.g. switched to Mine) falls back to All (web/Issues.tsx).
        .onChange(of: chipGroups.map(\.id), initial: true) { _, ids in
            if store.issueList != nil && groupFilter != "all" && !ids.contains(groupFilter) { groupFilter = "all" }
        }
        .toolbar {
            if team {
                // Whose to-dos: the Chats list's filter menu (TaskListView ListFilterMenu, web/SideSort.tsx ShowWho),
                // filled while it shows Everyone.
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        Picker(selection: Haptics.ticking($whoRaw)) {
                            Label(tr("Only mine"), systemImage: "person").tag(IssueRules.Who.mine.rawValue)
                            Label(tr("Everyone"), systemImage: "person.2").tag(IssueRules.Who.all.rawValue)
                        } label: { Text(tr("Show")) }
                        .pickerStyle(.inline)
                    } label: {
                        Label(tr("Whose to-dos"), systemImage: who == .all ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease.circle")
                    }
                }
            }
            ToolbarItem(placement: .topBarTrailing) {
                if simple {
                    // The simple list has no Display options: only the way to the advanced page (web: More ›).
                    Menu {
                        Button { Task { await setStyle("advanced") } } label: { Label(tr("Advanced to-dos: board, status, priority"), systemImage: "rectangle.split.3x1") }
                    } label: { Label(tr("More"), systemImage: "ellipsis.circle") }
                } else {
                    // Display (Linear's Display options on the phone, web/issues.ts): grouping, ordering with its
                    // direction. No board on a phone (Linear's app has none either): the grouping makes the sections.
                    Menu {
                        Picker(selection: $groupRaw) {
                            ForEach(IssueRules.GroupBy.allCases) { g in Text(g.name).tag(g.rawValue) }
                        } label: { Label(tr("Grouping"), systemImage: "square.grid.2x2") }
                        .pickerStyle(.menu)
                        Picker(selection: $orderRaw) {
                            ForEach(IssueRules.OrderBy.allCases) { o in Label(o.name, systemImage: o.icon).tag(o.rawValue) }
                        } label: { Label(tr("Ordering"), systemImage: "arrow.up.arrow.down") }
                        .pickerStyle(.menu)
                        if orderBy.hasDirection {
                            Button { desc.toggle() } label: {
                                Label(desc ? tr("Descending") : tr("Ascending"), systemImage: desc ? "arrow.up" : "arrow.down")
                            }
                        }
                        if !isDefault {
                            Button {
                                orderRaw = IssueRules.OrderBy.priority.rawValue; desc = false
                                groupRaw = IssueRules.GroupBy.who.rawValue
                            } label: { Label(tr("Reset to default"), systemImage: "arrow.counterclockwise") }
                        }
                        Divider()
                        Button { Task { await setStyle("simple") } } label: { Label(tr("Simple checklist"), systemImage: "checklist") }
                    } label: {
                        // Sliders, as on the computer (web/Issues.tsx): the funnel lines are the filter's.
                        Label(tr("Display"), systemImage: "slider.horizontal.3")
                    }
                }
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button { adding = true } label: { Label(tr("New to-do"), systemImage: "plus") }
                    .keyboardShortcut("n")
            }
        }
        #if DEBUG
        // The shots' `-demoIssue <key>`: that issue's page.
        .onChange(of: store.issueList?.issues.count, initial: true) { _, _ in
            if editing == nil, let k = UserDefaults.standard.string(forKey: "demoIssue"), let i = store.issueList?.issues.first(where: { $0.key == k }) {
                UserDefaults.standard.removeObject(forKey: "demoIssue")
                editing = i
            }
        }
        #endif
        .sheet(item: $editing) { i in IssueEditor(issue: i, openTask: openTask).environmentObject(store) }
        .sheet(isPresented: $adding) {
            // A new issue goes where the person looks (web/issues.ts quickAddHow): under Mine, alone or in the simple
            // list it is mine, under Everyone the backlog.
            IssueEditor(issue: nil, defaultGroup: groupFilter == "all" ? nil : groupFilter, mine: simple || !team || who == .mine,
                        openTask: openTask).environmentObject(store)
        }
    }

    /// Grouped by who does it (the web's board lanes as sections, web/issues.ts boardLaneIds): I do it (We do it under
    /// Everyone), Todo (what nobody does yet; not under Mine with several people), Done folded below with the last 14
    /// days and "Show older".
    @ViewBuilder private func whoSections(_ all: [Issue]) -> some View {
        // Mine first: I do it, then what nobody does yet, Done last.
        let lanes: [IssueRules.Lane] = [.people] + (shownLanes.contains(.backlog) ? [.backlog] : []) + [.done]
        ForEach(lanes) { l in
            let items = IssueRules.inLane(l, all, order: orderBy, desc: desc)
            let recent = l == .done && !showOlder ? items.filter { IssueRules.recentDone($0, windowMs: doneWindow.ms) } : items
            if !items.isEmpty || l == .people {
                Section {
                    if l != .done || showDone {
                        ForEach(recent) { row($0) }
                        if l == .done && (items.count > recent.count || (showOlder && items.contains { !IssueRules.recentDone($0, windowMs: doneWindow.ms) })) {
                            Button { withAnimation(.snappy) { showOlder.toggle() } } label: {
                                Text(showOlder ? tr(doneWindow.only) : tr("Show {n} older", ["n": items.count - recent.count]))
                                    .font(.subheadline.weight(.medium))
                                    .frame(maxWidth: .infinity)
                            }
                            .buttonStyle(.borderless)
                            .listRowBackground(Color.clear).listRowSeparator(.hidden)
                        }
                    }
                    if l == .people && items.isEmpty {
                        Text(query.isEmpty ? tr("Nothing to do.") : tr("No to-do matches."))
                            .font(.subheadline).foregroundStyle(Palette.inkMuted)
                            .frame(maxWidth: .infinity, alignment: .center).padding(.vertical, 24)
                            .listRowBackground(Color.clear).listRowSeparator(.hidden)
                    }
                } header: {
                    let head = HStack(spacing: 6) {
                        Image(systemName: l == .done ? "checkmark.circle.fill" : l == .backlog ? "circle.dashed" : "person")
                            .foregroundStyle(l == .done ? IssueRules.statusColor("done") : Palette.inkMuted)
                        Text(IssueRules.laneName(l, who: who, team: team)).foregroundStyle(Palette.ink)
                        Text("\(l == .done ? recent.count : items.count)").foregroundStyle(Palette.inkFaint)
                        if l == .done { Image(systemName: showDone ? "chevron.down" : "chevron.right").font(.caption2.weight(.semibold)).foregroundStyle(Palette.inkFaint) }
                    }
                    .font(.footnote.weight(.semibold))
                    .textCase(nil)
                    if l == .done {
                        Button { withAnimation(.snappy) { showDone.toggle() } } label: { head }
                            .buttonStyle(.plain)
                            .accessibilityLabel(showDone ? tr("Hide done to-dos") : tr("Show done to-dos"))
                    } else { head }
                }
            }
        }
    }

    /// The list (web/Issues.tsx): one section per group of the grouping; under Status, Done and Won't do fold below.
    /// Done ones for the last 14 days.
    @ViewBuilder private func listSections(_ all: [Issue]) -> some View {
        let byStatus = groupBy == .status
        let groups = IssueRules.groupIssues(all.filter { IssueRules.recentEnough($0, windowMs: doneWindow.ms) }, groupBy, ctx, IssueRules.doneLast(cmp))
        ForEach(groups, id: \.key) { g in
            let folds = byStatus && (g.key == "done" || g.key == "canceled")
            Section {
                if !folds || showDone { ForEach(g.items) { row($0) } }
            } header: {
                if groupBy != .none {
                    if folds {
                        Button { withAnimation(.snappy) { showDone.toggle() } } label: {
                            HStack(spacing: 6) {
                                groupHeader(g.key, g.items.count)
                                Image(systemName: showDone ? "chevron.down" : "chevron.right").font(.caption2.weight(.semibold)).foregroundStyle(Palette.inkFaint)
                            }
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(showDone ? tr("Hide done to-dos") : tr("Show done to-dos"))
                    } else {
                        groupHeader(g.key, g.items.count)
                    }
                }
            }
        }
        if all.filter({ !IssueRules.closed($0) }).isEmpty {
            Text(query.isEmpty ? tr("Nothing to do.") : tr("No to-do matches."))
                .font(.subheadline).foregroundStyle(Palette.inkMuted)
                .frame(maxWidth: .infinity, alignment: .center).padding(.vertical, 24)
                .listRowBackground(Color.clear).listRowSeparator(.hidden)
        }
    }

    /// The small mark in front of a group's name: its status or priority icon, a group's color.
    @ViewBuilder private func groupMark(_ key: String) -> some View {
        switch groupBy {
        case .status: StatusGlyph(status: key, size: 13)
        case .priority: PriorityGlyph(priority: Int(key) ?? 0, size: 13)
        case .group: Circle().fill(Color(personHex: store.issueList?.groups.first { $0.id == key }?.color ?? "") ?? Palette.inkFaint).frame(width: 7, height: 7)
        case .label where key != IssueRules.noLabel:
            Circle().fill(Color(personHex: store.issueList?.labels.first { $0.name.lowercased() == key }?.color ?? "") ?? Palette.inkFaint).frame(width: 7, height: 7)
        default: EmptyView()
        }
    }

    private func groupHeader(_ key: String, _ n: Int) -> some View {
        HStack(spacing: 6) {
            groupMark(key)
            Text(IssueRules.groupName(groupBy, key, store.issueList)).foregroundStyle(Palette.ink)
            Text("\(n)").foregroundStyle(Palette.inkFaint)
        }
        .font(.footnote.weight(.semibold))
        .textCase(nil)
    }

    private var groupChips: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                Button { groupFilter = "all" } label: { Text(tr("All")).padding(.horizontal, 12).frame(height: 28) }
                    .buttonStyle(ChipStyle(on: groupFilter == "all"))
                ForEach(chipGroups) { g in
                    Button { groupFilter = groupFilter == g.id ? "all" : g.id } label: {
                        HStack(spacing: 4) {
                            Circle().fill(Color(personHex: g.color) ?? Palette.inkFaint).frame(width: 7, height: 7)
                            Text(g.name)
                        }
                        .padding(.horizontal, 10).frame(height: 28)
                    }
                    .buttonStyle(ChipStyle(on: groupFilter == g.id))
                }
            }
            .font(.footnote)
            .padding(.horizontal, 16)
        }
    }

    private func row(_ i: Issue) -> some View {
        // A card with room to the screen's edges (16 pt, like the group chips above it). On the left the status circle:
        // a tap picks the status (Done ticks it off), like Linear's phone app and the web's row; the rest opens the to-do.
        HStack(alignment: .top, spacing: 0) {
            Menu {
                Picker(tr("Status"), selection: Binding(get: { i.status }, set: { s in setStatus(i, s) })) {
                    ForEach(IssueRules.statuses, id: \.self) { s in Label { Text(IssueRules.name(s)) } icon: { IssueGlyph.menuImage(status: s) }.tag(s) }
                }
            } label: {
                StatusGlyph(status: i.status, size: 17)
                    .frame(width: 44, height: 42)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.borderless)
            .disabled(store.offline)
            .accessibilityLabel(tr("Status"))
            .accessibilityValue(IssueRules.name(i.status))
            Button { editing = i } label: {
                IssueRow(issue: i, store: store).equatable()
                    .padding(.trailing, 12)
                    .padding(.vertical, 10)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(Rectangle())
            }
            .buttonStyle(PressableStyle())
        }
            .background(Color.clear.raisedCard())
            .listRowInsets(EdgeInsets(top: 0, leading: 16, bottom: 0, trailing: 16))
            .listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
            .swipeActions(edge: .leading) {
                if !IssueRules.closed(i) {
                    Button { done(i) } label: { Label(tr("Done"), systemImage: "checkmark") }.tint(.green)
                } else {
                    Button { Task { _ = await store.editIssue(i, ["status": "todo"]) } } label: { Label(tr("Open again"), systemImage: "arrow.uturn.backward") }.tint(Palette.swipeQuiet)
                }
            }
            .swipeActions(edge: .trailing) {
                // From the backlog into the person's own lane (web: drop on You do it).
                if !simple && IssueRules.lane(i) == .backlog {
                    Button { Task { _ = await store.editIssue(i, IssueRules.moveInto(.people, i, me: me)) } } label: { Label(tr("Take it"), systemImage: "person") }.tint(.blue)
                }
            }
    }

    private func setStatus(_ i: Issue, _ s: String) {
        guard s != i.status else { return }
        if s == "done" { done(i); return }
        Haptics.selection()
        Task { _ = await store.editIssue(i, ["status": s]) }
    }

    private func done(_ i: Issue) {
        Haptics.selection()
        Task { _ = await store.editIssue(i, ["status": "done"]) }
    }

    // MARK: The simple checklist

    /// The simple list (web/Issues.tsx `simpleList`): the open to-dos under Overdue, Today, Next 7 days, Later, No date
    /// (only the sections with something in them; a just ticked one keeps its place), then Done folded at the bottom
    /// (the last 14 days, last done first).
    @ViewBuilder private func simpleSections(_ all: [Issue]) -> some View {
        let open = all.filter { !IssueRules.closed($0) || justDone.contains($0.id) }.map { i -> Issue in
            var x = i
            if justDone.contains(i.id) { x.status = "todo" }
            return x
        }
        let secs = IssueRules.dueSections(open)
        let done = all.filter { IssueRules.closed($0) && !justDone.contains($0.id) && IssueRules.recentDone($0, windowMs: doneWindow.ms) }.sorted(by: IssueRules.byDone)
        let others = IssueRules.othersShown(all, me: me)
        ForEach(secs, id: \.bucket) { sec in
            Section {
                ForEach(sec.items) { simpleRow($0, others: others) }
            } header: {
                HStack(spacing: 6) {
                    Text(tr(sec.bucket)).foregroundStyle(sec.bucket == "Overdue" ? Palette.danger : Palette.ink)
                    Text("\(sec.items.count)").foregroundStyle(Palette.inkFaint)
                }
                .font(.footnote.weight(.semibold))
                .textCase(nil)
            }
        }
        if !done.isEmpty {
            Section {
                if showDone { ForEach(done) { simpleRow($0, others: others) } }
            } header: {
                Button { withAnimation(.snappy) { showDone.toggle() } } label: {
                    HStack(spacing: 6) {
                        Text(tr("Done")).foregroundStyle(Palette.ink)
                        Text("\(done.count)").foregroundStyle(Palette.inkFaint)
                        Image(systemName: showDone ? "chevron.down" : "chevron.right").font(.caption2.weight(.semibold)).foregroundStyle(Palette.inkFaint)
                    }
                    .font(.footnote.weight(.semibold))
                }
                .buttonStyle(.plain)
                .textCase(nil)
                .accessibilityLabel(showDone ? tr("Hide done to-dos") : tr("Show done to-dos"))
            }
        }
        if secs.isEmpty {
            Text(query.isEmpty ? tr("Nothing to do.") : tr("No to-do matches."))
                .font(.subheadline).foregroundStyle(Palette.inkMuted)
                .frame(maxWidth: .infinity, alignment: .center).padding(.vertical, 24)
                .listRowBackground(Color.clear).listRowSeparator(.hidden)
        }
    }

    /// One row of the simple list: a circle to tick, the title (struck through once done), the group (while all groups
    /// show), the due date, and who does it only when a to-do on screen is someone else's.
    private func simpleRow(_ i: Issue, others: Bool) -> some View {
        let ticked = IssueRules.closed(i) || justDone.contains(i.id)
        return Button { editing = store.issueList?.issues.first { $0.id == i.id } ?? i } label: {
            HStack(alignment: .top, spacing: 10) {
                Button { check(i) } label: {
                    Image(systemName: ticked ? "checkmark.circle.fill" : "circle")
                        .font(.system(size: 20))
                        .foregroundStyle(ticked ? Palette.inkFaint : Palette.inkMuted)
                        .frame(width: 28, height: 28)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.borderless)
                .accessibilityLabel(ticked ? tr("Mark as not done") : tr("Mark as done"))
                VStack(alignment: .leading, spacing: 4) {
                    Text(i.text).font(.body).foregroundStyle(ticked ? Palette.inkFaint : Palette.ink).strikethrough(ticked).multilineTextAlignment(.leading)
                    let group = groupFilter == "all" ? store.issueGroup(i.group) : nil
                    let due = ticked ? nil : i.due.map { TodoRules.label($0) }
                    if group != nil || due != nil || others {
                        HStack(spacing: 8) {
                            if let due { Text(due.text).fontWeight(.medium).foregroundStyle(TodoRules.color(due.tone)) }
                            if let group {
                                HStack(spacing: 4) {
                                    Circle().fill(Color(personHex: group.color) ?? Palette.inkFaint).frame(width: 7, height: 7)
                                    Text(group.name)
                                }
                                .foregroundStyle(Palette.inkFaint)
                            }
                            if others { Label(store.assigneeName(i.assignee), systemImage: "person").labelStyle(.titleAndIcon).foregroundStyle(Palette.inkMuted) }
                        }
                        .font(.caption)
                        .lineLimit(1)
                    }
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .background(Color.clear.raisedCard())
            .contentShape(Rectangle())
        }
        .buttonStyle(PressableStyle())
        .listRowInsets(EdgeInsets(top: 0, leading: 16, bottom: 0, trailing: 16))
        .listRowBackground(Color.clear)
        .listRowSeparator(.hidden)
    }

    /// Ticks a to-do in the simple list: done (it stays struck through in its place for 3 s, then goes down to Done),
    /// or open again (web/Issues.tsx `check`).
    private func check(_ i: Issue) {
        // The list's own copy: a just ticked row shows as open while it waits for its 3 s.
        let real = store.issueList?.issues.first { $0.id == i.id } ?? i
        let closed = IssueRules.closed(real)
        Haptics.light()
        if closed {
            _ = withAnimation(.snappy) { justDone.remove(i.id) }
        } else {
            withAnimation(.snappy) { _ = justDone.insert(i.id) }
            Task {
                try? await Task.sleep(for: .seconds(3))
                _ = withAnimation(.snappy) { justDone.remove(i.id) }
            }
        }
        Task { _ = await store.editIssue(real, ["status": closed ? "todo" : "done"]) }
    }

    /// Simple checklist or advanced: the person's own setting on the server (`todoStyle`), the same one Settings ›
    /// To-dos › To-do style changes.
    private func setStyle(_ v: String) async {
        guard let api = store.api else { return }
        do { store.personal = try await api.setPersonal("todoStyle", v) } catch { store.notice = error.localizedDescription }
    }
}

/// One issue in the advanced list: priority, key, title; below its labels, who does it and the due date.
/// It gets what it shows from the Store when it is made and does not observe the Store itself, and it is Equatable on
/// that (`.equatable()` in the list): a change elsewhere redraws no issue row.
struct IssueRow: View, Equatable {
    struct LabelDot: Equatable { let name: String; let color: Color }
    let issue: Issue
    /// Who does it, when the row names them (nil: not shown).
    let assignee: String?
    let labels: [LabelDot]
    let groupName: String?
    let due: (text: String, tone: TodoRules.Tone)?
    /// The working agent's Now line, decided when the row is made. The row does not observe the Store.
    let agentNow: String?

    @MainActor init(issue: Issue, store: Store) {
        self.issue = issue
        assignee = (issue.assignee != nil || (store.issueList?.people.count ?? 0) > 1) ? store.assigneeName(issue.assignee) : nil
        labels = issue.labels.prefix(3).map { LabelDot(name: $0, color: store.labelColor($0)) }
        groupName = store.issueGroup(issue.group)?.name
        due = issue.due.map { TodoRules.label($0) }
        if let working = store.agentTask(of: issue), !IssueRules.closed(issue), working.busy || working.status == "working", let now = working.now?.shown(), !now.isEmpty {
            agentNow = now
        } else {
            agentNow = nil
        }
    }

    static func == (a: IssueRow, b: IssueRow) -> Bool {
        a.issue == b.issue && a.assignee == b.assignee && a.labels == b.labels && a.groupName == b.groupName
            && a.due?.text == b.due?.text && a.due?.tone == b.due?.tone && a.agentNow == b.agentNow
    }

    var body: some View {
        let closed = IssueRules.closed(issue)
        HStack(alignment: .top, spacing: 10) {
            VStack(alignment: .leading, spacing: 4) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(issue.text).font(.body).foregroundStyle(closed ? Palette.inkFaint : Palette.ink).strikethrough(issue.status == "canceled").multilineTextAlignment(.leading)
                }
                HStack(spacing: 8) {
                    // The priority only when one is set (the web's cards do the same); then Linear's key.
                    if issue.priority > 0 {
                        PriorityGlyph(priority: issue.priority, size: 11)
                    }
                    Text(issue.key).monospacedDigit().foregroundStyle(Palette.inkFaint)
                    if let assignee {
                        Label(assignee, systemImage: "person")
                            .labelStyle(.titleAndIcon).foregroundStyle(Palette.inkMuted)
                    }
                    if let d = due, !closed {
                        Text(d.text).fontWeight(.medium).foregroundStyle(TodoRules.color(d.tone))
                    }
                    ForEach(labels, id: \.name) { l in
                        HStack(spacing: 3) {
                            Circle().fill(l.color).frame(width: 6, height: 6)
                            Text(l.name)
                        }
                        .foregroundStyle(Palette.inkFaint)
                    }
                    if let g = groupName {
                        Text(g).foregroundStyle(Palette.inkFaint).lineLimit(1)
                    }
                }
                .font(.caption)
                .lineLimit(1)
                // A working agent's Now line (web: the card's `is-now`).
                if let now = agentNow {
                    Text(now).font(.caption).foregroundStyle(Palette.inkFaint).lineLimit(1)
                }
            }
            Spacer(minLength: 0)
        }
        .contentShape(Rectangle())
    }
}

/// An issue's page (sheet), laid out like Linear's: the key, a large title, the notes, then the properties as chips
/// (status, priority, who does it, due date, group, tags; each a menu; the simple style only who does it, due date and
/// group, web/Issues.tsx) and the chat a done card's to-do came from. Save (top right) closes the page at once and saves
/// behind it; a failed save shows as the app's notice.
/// `issue` nil: a new issue (left without group and labels, a small model files and labels it, like the web's quick add).
struct IssueEditor: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    let issue: Issue?
    var defaultGroup: String?
    /// A new issue from the Mine view: for me (else the backlog).
    var mine = false
    /// From a board column (Display › Columns): its status, priority or label.
    var defaultStatus: String? = nil
    var defaultPriority: Int? = nil
    var defaultLabel: String? = nil
    let openTask: (String) -> Void

    @State private var text = ""
    @State private var notes = ""
    @State private var status = "backlog"
    @State private var priority = 0
    @State private var assignee: String?
    @State private var group: String?
    @State private var labels: Set<String> = []
    @State private var due: String?
    @State private var pickDay = false
    @State private var day = Date()
    @State private var busy = false
    @FocusState private var titleFocus: Bool
    /// The simple style: no status, priority or tags (web/Issues.tsx).
    private var simple: Bool { store.todoSimple }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if let i = issue {
                        Text(i.key).font(.footnote.weight(.medium)).monospacedDigit().foregroundStyle(Palette.inkFaint)
                    }
                    TextField(issue == nil ? tr("What needs doing") : tr("Title"), text: $text, axis: .vertical)
                        .font(.title2.weight(.semibold))
                        .foregroundStyle(Palette.ink)
                        .focused($titleFocus)
                    TextField(tr("Add notes…"), text: $notes, axis: .vertical)
                        .font(.body)
                        .foregroundStyle(Palette.inkMuted)
                        .lineLimit(2...12)
                    properties
                    if pickDay {
                        DatePicker(tr("Due date"), selection: $day, displayedComponents: .date)
                            .datePickerStyle(.graphical)
                            .onChange(of: day) { _, d in due = TodoRules.dayString(d) }
                            .padding(10)
                            .raisedCard()
                    }
                    if let i = issue {
                        agentPart(i)
                        fromPart(i)
                    }
                }
                .padding(.horizontal, 20)
                .padding(.top, 8)
                .padding(.bottom, 32)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(Palette.bg)
            .navigationTitle(issue == nil ? tr("New to-do") : "")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button { dismiss() } label: { Image(systemName: "xmark") }
                        .accessibilityLabel(tr("Cancel"))
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(issue == nil ? tr("Add") : tr("Save")) { save() }
                        .fontWeight(.semibold)
                        .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || busy)
                }
            }
        }
        .onAppear {
            fill()
            if issue == nil { titleFocus = true }
        }
    }

    // MARK: Properties (Linear's chips)

    private var properties: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(tr("Properties")).font(.footnote.weight(.medium)).foregroundStyle(Palette.inkFaint)
            FlowLayout(spacing: 8) {
                if !simple {
                    Menu {
                        Picker(tr("Status"), selection: $status) {
                            ForEach(IssueRules.statuses, id: \.self) { s in Label { Text(IssueRules.name(s)) } icon: { IssueGlyph.menuImage(status: s) }.tag(s) }
                        }
                    } label: { chip(nil, IssueRules.name(status), glyph: AnyView(StatusGlyph(status: status, size: 13))) }
                    Menu {
                        Picker(tr("Priority"), selection: $priority) {
                            ForEach([1, 2, 3, 4, 0], id: \.self) { p in Label { Text(tr(IssueRules.priorities[p])) } icon: { IssueGlyph.menuImage(priority: p) }.tag(p) }
                        }
                    } label: { chip(nil, tr(IssueRules.priorities[priority]), glyph: AnyView(PriorityGlyph(priority: priority, size: 13))) }
                }
                // Who does it: with several people, or when someone else does it (web/Issues.tsx).
                if !simple || IssueRules.whoShown(people: store.issueList?.people.count ?? 0) || (assignee != nil && assignee != store.issueList?.me) {
                    Menu {
                        Picker(tr("Who does it"), selection: $assignee) {
                            Text(tr("Nobody yet")).tag(String?.none)
                            if let me = store.issueList?.me { Text(tr("You")).tag(Optional(me)) }
                            ForEach((store.issueList?.people ?? []).filter { $0.id != store.issueList?.me }, id: \.id) { p in Text(p.name).tag(Optional(p.id)) }
                        }
                    } label: { chip("person.crop.circle", store.assigneeName(assignee), faint: assignee == nil) }
                }
                Menu {
                    Button { setDue(Date()) } label: { Label(tr("Today"), systemImage: "sun.max") }
                    Button { setDue(Calendar.current.date(byAdding: .day, value: 1, to: Date())!) } label: { Label(tr("Tomorrow"), systemImage: "sunrise") }
                    Button { setDue(Calendar.current.date(byAdding: .day, value: 7, to: Date())!) } label: { Label(tr("In a week"), systemImage: "calendar") }
                    Button { pickDay = true; if due == nil { setDue(day) } } label: { Label(tr("Pick a date…"), systemImage: "calendar.badge.plus") }
                    if due != nil {
                        Button(role: .destructive) { due = nil; pickDay = false } label: { Label(tr("No due date"), systemImage: "xmark") }
                    }
                } label: {
                    if let d = due {
                        let l = TodoRules.label(d)
                        chip("calendar", l.text, tint: TodoRules.color(l.tone))
                    } else {
                        chip("calendar", tr("Due date"), faint: true)
                    }
                }
                if !store.issueGroups.isEmpty || group != nil {
                    Menu {
                        Picker(tr("Group"), selection: $group) {
                            Text(tr("None")).tag(String?.none)
                            ForEach(store.issueGroups) { g in Text(g.name).tag(Optional(g.id)) }
                        }
                    } label: {
                        if let g = store.issueGroup(group) {
                            chip(nil, g.name, dot: Color(personHex: g.color) ?? Palette.inkFaint)
                        } else {
                            chip("folder", tr("Group"), faint: true)
                        }
                    }
                }
                if !simple, let all = store.issueList?.labels, !all.isEmpty {
                    Menu {
                        ForEach(all, id: \.name) { l in
                            Toggle(isOn: Binding(get: { labels.contains(l.name) }, set: { on in if on { labels.insert(l.name) } else { labels.remove(l.name) } })) { Text(l.name) }
                                .toggleStyle(.automatic) // a menu's tick, not the app's LiveSwitchStyle (Theme.swift)
                        }
                    } label: {
                        if labels.isEmpty {
                            chip("tag", tr("Tags"), faint: true)
                        } else {
                            chip(nil, labels.count == 1 ? labels.first! : tr("{n} tags", ["n": labels.count]), dot: store.labelColor(labels.sorted().first!))
                        }
                    }
                }
            }
        }
        .padding(.top, 6)
    }

    /// One property chip (Linear's): an icon or a colour dot, the value; faint while it is not set.
    private func chip(_ icon: String?, _ text: String, tint: Color = Palette.inkMuted, faint: Bool = false, dot: Color? = nil, glyph: AnyView? = nil) -> some View {
        HStack(spacing: 6) {
            if let dot { Circle().fill(dot).frame(width: 8, height: 8) }
            if let glyph { glyph }
            if let icon { Image(systemName: icon).font(.system(size: 12, weight: .semibold)).foregroundStyle(faint ? Palette.inkFaint : tint) }
            Text(text).font(.subheadline.weight(.medium)).foregroundStyle(faint ? Palette.inkFaint : Palette.ink).lineLimit(1)
        }
        .padding(.horizontal, 11)
        .frame(height: 32)
        .background(Palette.surfaceStrong.opacity(0.55), in: Capsule())
        .overlay(Capsule().strokeBorder(Palette.line.opacity(0.8), lineWidth: 0.5))
        .contentShape(Capsule())
    }

    private func setDue(_ d: Date) {
        day = d
        due = TodoRules.dayString(d)
    }

    // MARK: Let an agent do it

    /// An open to-do: "Let an agent do it" (a new task does it and ticks it when done), or the agent's task while one
    /// works on it (web/Todos.tsx).
    @ViewBuilder private func agentPart(_ i: Issue) -> some View {
        if let agent = store.agentTask(of: i) {
            actionRow("bubble.left.and.text.bubble.right", tr("Open the agent's chat")) { dismiss(); openTask(agent.id) }
                .raisedCard()
                .padding(.top, 10)
        } else if !IssueRules.closed(i) {
            VStack(alignment: .leading, spacing: 8) {
                actionRow("play", tr("Let an agent do it")) { Task { await handOff(i) } }
                    .disabled(busy)
                    .raisedCard()
                Text(tr("A new chat does this to-do and ticks it when done."))
                    .font(.footnote).foregroundStyle(Palette.inkFaint)
            }
            .padding(.top, 10)
        }
    }

    /// Hands it to a new task and opens that task. Changed notes go along (the web does the same).
    private func handOff(_ i: Issue) async {
        busy = true
        defer { busy = false }
        let changed = notes.trimmingCharacters(in: .whitespacesAndNewlines) != (i.notes ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard let id = await store.handIssueToAgent(i, note: changed ? notes : nil) else { return }
        dismiss()
        openTask(id)
    }

    // MARK: Where it came from

    /// A done card's to-do: the chat it came from.
    @ViewBuilder private func fromPart(_ i: Issue) -> some View {
        if let from = i.taskId.flatMap({ store.task($0) }) {
            actionRow("arrow.uturn.backward", tr("Open the chat it came from")) { dismiss(); openTask(from.id) }
                .raisedCard()
                .padding(.top, 10)
        }
    }

    private func actionRow(_ icon: String, _ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 12) {
                Image(systemName: icon).font(.system(size: 14, weight: .semibold)).frame(width: 20)
                Text(title).font(.body)
                Spacer(minLength: 0)
                Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(Palette.inkFaint)
            }
            .foregroundStyle(Palette.ink)
            .padding(.horizontal, 12)
            .frame(minHeight: 46)
            .contentShape(Rectangle())
        }
        .buttonStyle(PressableStyle())
    }

    private func fill() {
        guard let i = issue else {
            group = defaultGroup
            if mine, let me = store.issueList?.me { assignee = me; status = "todo" }
            if let s = defaultStatus { status = s }
            if let p = defaultPriority { priority = p }
            if let l = defaultLabel { labels = [l] }
            return
        }
        text = i.text
        notes = i.notes ?? ""
        status = i.status
        priority = i.priority
        assignee = i.assignee
        group = i.group
        labels = Set(i.labels)
        due = i.due
        if let d = i.due.flatMap(TodoRules.date) { day = d }
    }

    /// Closes the page at once (Linear's way) and saves behind it; the list shows the change right away
    /// (`editIssue` is optimistic) and a failed save comes back as the app's notice.
    private func save() {
        let fields: [String: Any] = [
            "title": text.trimmingCharacters(in: .whitespacesAndNewlines),
            "notes": notes,
            "status": status,
            "priority": priority,
            "assignee": assignee.map { $0 as Any } ?? NSNull(),
            "group": group.map { $0 as Any } ?? NSNull(),
            "labels": Array(labels).sorted(),
            "due": due.map { $0 as Any } ?? NSNull(),
        ]
        let store = store
        if let i = issue {
            // Only what changed: any change makes a task's own issue the person's (server/issues.ts `apply`).
            var changed: [String: Any] = [:]
            if fields["title"] as? String != i.text { changed["title"] = fields["title"] }
            if notes != (i.notes ?? "") { changed["notes"] = notes }
            if status != i.status { changed["status"] = status }
            if priority != i.priority { changed["priority"] = priority }
            if assignee != i.assignee { changed["assignee"] = fields["assignee"] }
            if group != i.group { changed["group"] = fields["group"] }
            if labels != Set(i.labels) { changed["labels"] = fields["labels"] }
            if due != i.due { changed["due"] = fields["due"] }
            dismiss()
            if !changed.isEmpty { Task { _ = await store.editIssue(i, changed) } }
        } else {
            var f = fields
            if due == nil { f.removeValue(forKey: "due") }
            // Like the web's quick add: without a group or labels a small model names, files and labels it.
            if group == nil && labels.isEmpty { f["tidy"] = true }
            dismiss()
            Task { _ = await store.addIssue(f) }
        }
    }
}
