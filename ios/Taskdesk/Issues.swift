import SwiftUI

/// The To-dos tab (docs/todos.md, the web's To-dos page in web/Issues.tsx): things people do, in the person's style
/// (`todoStyle`, Settings › To-dos). Simple, the default: a plain checklist by due date (`dueSections`), a circle
/// ticks it. Advanced: the issue tracker like the web's, the board one lane at a time (Todo · I do it · Done, web/issues.ts
/// laneOf; Done shows the last 14 days) or the list by status. Group chips, search, Mine · Everyone only with several
/// people (`whoShown`); a tap opens the to-do, a swipe marks it done. What agents do (a task's own issue) never shows
/// (`forPeople`). Same words and rules as web/issues.ts.
enum IssueRules {
    static func previousFields(_ i: Issue, keys: Set<String>) -> [String: Any] {
        let values: [String: Any] = [
            "title": i.text, "notes": i.notes ?? "", "status": i.status, "priority": i.priority,
            "labels": i.labels, "group": i.group.map { $0 as Any } ?? NSNull(),
            "assignee": i.assignee.map { $0 as Any } ?? NSNull(), "due": i.due.map { $0 as Any } ?? NSNull(),
            "remind": i.remind ?? [], "order": i.order ?? 0
        ]
        return values.filter { keys.contains($0.key) || ($0.key == "remind" && keys.contains("due")) }
    }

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
        SearchMatch.matches([i.text, i.key, i.notes] + i.labels.map { Optional($0) }, q)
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
    /// What AI agents may do with the person's own to-dos (Settings › To-dos › AI agents; web/issues.ts AGENT_TODO_MODES).
    static let agentTodoModes: [(id: String, name: String, tip: String)] = [
        ("auto", "Automatically", "AI agents add and edit to-dos you need to do on their own"), // i18n-ignore: tr() where shown
        ("ask", "Only when I ask", "AI agents add or edit your to-dos only when you tell them to or approve it"), // i18n-ignore: tr() where shown
        ("off", "Never", "AI agents can't add, edit or tick your to-dos"), // i18n-ignore: tr() where shown
    ]
    static func agentTodos(_ v: String?) -> (id: String, name: String, tip: String) {
        agentTodoModes.first { $0.id == v } ?? agentTodoModes[1]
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

    /// Same drop as web/issues.ts. A tag move preserves other tags, including their spelling.
    static func moveFields(_ i: Issue, by: GroupBy, from: String, to: String, name: String, me: String,
                           rows: [Issue], before: String?, order: OrderBy) -> [String: Any] {
        var fields: [String: Any] = [:]
        if from != to {
            switch by {
            case .status: fields["status"] = to
            case .priority: if let p = Int(to) { fields["priority"] = p }
            case .group: fields["group"] = to.isEmpty ? NSNull() as Any : to
            case .label:
                let rest = i.labels.filter { $0.lowercased() != from && $0.lowercased() != to }
                fields["labels"] = to == noLabel ? [] : rest + [name]
            case .who:
                guard let lane = Lane(rawValue: to) else { return [:] }
                fields = moveInto(lane, i, me: me)
            case .none: break
            }
        }
        if from == to && by == .who && to == "done" { return [:] }
        guard order == .manual || (by == .who && from != to) else { return fields }
        let others = rows.filter { $0.id != i.id }
        let at = others.firstIndex { $0.id == before } ?? others.count
        let prev = at > 0 ? others[at - 1].order : nil
        let next = at < others.count ? others[at].order : nil
        switch (prev, next) {
        case let (a?, b?): fields["order"] = (a + b) / 2
        case let (a?, nil): fields["order"] = a + 1
        case let (nil, b?): fields["order"] = b - 1
        default: fields["order"] = i.order ?? 0
        }
        return fields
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

    func issueUndo(_ text: String, action: @escaping (API) async throws -> Void) {
        show(text, undo: { [weak self] in
            guard let self, let api = self.api else { return }
            Task {
                do { try await action(api) } catch { self.notice = error.localizedDescription }
                await self.loadIssues()
            }
        }, reopen: nil)
    }

    func deleteIssue(_ i: Issue) async {
        guard let api else { return }
        do {
            try await api.deleteIssue(i.id)
            await loadIssues()
            issueUndo(tr("Deleted “{text}”", ["text": i.text])) { try await $0.restoreIssue(i.id) }
        } catch { notice = error.localizedDescription }
    }

    func newIssueGroup(_ name: String) async -> String? {
        guard let api else { return nil }
        if let g = issueGroups.first(where: { $0.name.caseInsensitiveCompare(name) == .orderedSame }) { return g.id }
        do {
            let g = try await api.addIssueGroup(["name": name])
            await loadIssues()
            issueUndo(tr("New group")) { try await $0.deleteIssueGroup(g.id) }
            return g.id
        } catch { notice = error.localizedDescription; return nil }
    }

    func changeTag(_ before: IssueLabel?, to after: IssueLabel?) async throws {
        guard let api, let list = issueList else { throw URLError(.notConnectedToInternet) }
        if let after {
            if list.labels.contains(where: { $0 != before && $0.name.caseInsensitiveCompare(after.name) == .orderedSame }) {
                throw NSError(domain: "Issue", code: 1, userInfo: [NSLocalizedDescriptionKey: tr("This tag already exists.")])
            }
            let saved = try await api.setIssueLabel(after, was: before?.name)
            issueUndo(tr("Tags")) { api in
                if let before { _ = try await api.setIssueLabel(before, was: saved.name) }
                else { try await api.deleteIssueLabel(saved.name) }
            }
        } else if let before {
            let members = Set(list.issues.filter { $0.labels.contains(before.name) }.map(\.id))
            try await api.deleteIssueLabel(before.name)
            issueUndo(tr("Tags")) { api in
                _ = try await api.setIssueLabel(before)
                let current = try await api.issues()
                for i in current.issues where members.contains(i.id) && !i.labels.contains(before.name) {
                    try await api.editIssue(i.id, ["labels": i.labels + [before.name]])
                }
            }
        }
        await loadIssues()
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
            let old = IssueRules.previousFields(i, keys: Set(fields.keys))
            issueUndo(tr("Saved")) { try await $0.editIssue(i.id, old) }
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
            issueUndo(tr("{key} added", ["key": i.key])) { try await $0.deleteIssue(i.id) }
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

/// The simple checklist or the advanced list and horizontally scrolling board.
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
    @AppStorage("issueBoard") private var board = false
    @AppStorage("issueGrouping") private var listGrouping = "status"
    @AppStorage("issueBoardGrouping") private var boardGrouping = "who"
    @AppStorage("issueHidden") private var hiddenRaw = ""
    @State private var dragSession = UUID().uuidString
    @State private var draftColumn: Column?
    @State private var folded: Set<String> = []
    private var hidden: Set<String> { Set(hiddenRaw.split(separator: ",").map(String.init)) }
    private var grouping: Binding<String> { board ? $boardGrouping : $listGrouping }
    private static let properties = ["priority", "status", "labels", "due", "group", "assignee", "task"]
    private static let names = ["Priority", "Status", "Labels", "Due date", "Group", "Who does it", "Chat"]
    @State private var query = ""
    @State private var editing: Issue?
    @State private var adding = false
    @State private var newGroup = false
    @State private var groupName = ""
    @State private var tagsOpen = false
    @State private var draftGroup: String?
    @State private var showDone = false
    @State private var showOlder = false
    private var searching: Bool { !SearchMatch.terms(query).isEmpty }
    private var doneExpanded: Bool { showDone || searching }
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
    private var groupBy: IssueRules.GroupBy { IssueRules.GroupBy(rawValue: grouping.wrappedValue) ?? .defaultFor(board: board) }
    private var ctx: IssueRules.GroupCtx {
        let l = store.issueList
        return .init(me: l?.me ?? "me", people: l?.people.map(\.id) ?? [], groups: l?.groups.map(\.id) ?? [], labels: l?.labels.map(\.name) ?? [])
    }
    private var cmp: (Issue, Issue) -> Bool { IssueRules.sorter(orderBy, desc: desc) }
    private var isDefault: Bool { orderBy == .priority && !desc && groupBy == .defaultFor(board: board) && hidden.isEmpty }
    /// What the filter and the search show, before the group chip (web/Issues.tsx `scoped`).
    private var scoped: [Issue] {
        guard let l = store.issueList else { return [] }
        let (who, team, simple) = (who, team, simple)
        return l.issues.filter { i in IssueRules.shown(i, who: who, me: l.me, team: team, simple: simple) && IssueRules.matches(i, query) }
    }
    /// Keep the group chips independent of the query so search stays within the selected group.
    private var chipGroups: [IssueGroup] {
        let ids = IssueRules.mineGroupIds(store.issueList?.issues ?? [], who: who, me: me, team: team, simple: simple, windowMs: !simple && showOlder ? .infinity : doneWindow.ms)
        return store.issueGroups.filter { ids?.contains($0.id) ?? true }
    }
    private var hasUngrouped: Bool {
        let ids = IssueRules.mineGroupIds(scoped, who: who, me: me, team: team, simple: simple, windowMs: !simple && showOlder ? .infinity : doneWindow.ms)
        return ids?.contains("none") ?? (store.issueList?.issues.contains { ($0.group ?? "").isEmpty } ?? false)
    }
    private var shown: [Issue] {
        let all = scoped
        return groupFilter == "all" ? all : all.filter { ($0.group ?? "").isEmpty ? groupFilter == "none" : $0.group == groupFilter }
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
                // Whose to-dos is the filter menu in the toolbar; the groups, New group and tags stay here.
                if store.issueList != nil {
                    groupChips.listRowInsets(EdgeInsets()).listRowBackground(Color.clear).listRowSeparator(.hidden)
                }
            }
            if store.issueList == nil { issueListSkeleton }
            else if simple { simpleSections(all) } else { advanced(all) }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .background(Palette.bg)
        .listRowSpacing(8)
        .pinnedSearch($query, prompt: tr("Search to-dos"))
        .refreshable { await store.refresh() }
        .navigationTitle(tr("To-dos"))
        .onChange(of: [board ? "board" : "list", groupBy.rawValue], initial: true) { _, _ in
            showOlder = false
            folded = board ? [] : groupBy == .who ? ["done"] : groupBy == .status ? ["done", "canceled"] : []
        }
        // A picked group whose chip is gone (e.g. switched to Mine) falls back to All (web/Issues.tsx).
        .onChange(of: chipGroups.map(\.id) + (hasUngrouped ? ["none"] : []), initial: true) { _, ids in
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
                    Menu {
                        Picker(tr("Layout"), selection: $board) {
                            Text(tr("List")).tag(false)
                            Text(tr("Board")).tag(true)
                        }
                        Menu(tr("Display properties")) {
                            ForEach(Self.properties.indices, id: \.self) { index in
                                let key = Self.properties[index]
                                Toggle(tr(Self.names[index]), isOn: Binding(get: { !hidden.contains(key) }, set: { visible in
                                    var next = hidden
                                    if visible { next.remove(key) } else { next.insert(key) }
                                    hiddenRaw = next.sorted().joined(separator: ",")
                                }))
                            }
                        }
                        Picker(selection: grouping) {
                            ForEach(IssueRules.GroupBy.forLayout(board: board)) { g in Text(g.name).tag(g.rawValue) }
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
                                grouping.wrappedValue = IssueRules.GroupBy.defaultFor(board: board).rawValue; hiddenRaw = ""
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
        .sheet(isPresented: $tagsOpen) { IssueTags().environmentObject(store) }
        .alert(tr("New group"), isPresented: $newGroup) {
            TextField(tr("Name"), text: $groupName)
            Button(tr("Add")) {
                let name = groupName.trimmingCharacters(in: .whitespacesAndNewlines)
                groupName = ""
                Task {
                    if let id = await store.newIssueGroup(name) {
                        if team && who == .mine { draftGroup = id; adding = true }
                        else { groupFilter = id }
                    }
                }
            }.disabled(groupName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            Button(tr("Cancel"), role: .cancel) { groupName = "" }
        }
        .sheet(item: $editing) { i in IssueEditor(issue: i, openTask: openTask).environmentObject(store) }
        .sheet(isPresented: $adding, onDismiss: { draftGroup = nil; draftColumn = nil }) {
            newEditor.environmentObject(store)
        }
    }

    private var newEditor: some View {
        let key = draftColumn?.key
        let status = groupBy == .status ? key : groupBy == .who && key != "people" ? key : nil
        let mine = draftColumn == nil ? simple || !team || who == .mine : status != "backlog"
        let current = draftGroup ?? (["all", "none"].contains(groupFilter) ? nil : groupFilter)
        let group = groupBy == .group && key != nil ? (key == "" ? nil : key) : current
        return IssueEditor(issue: nil, defaultGroup: group, mine: mine, defaultStatus: status,
                           defaultPriority: groupBy == .priority ? key.flatMap { Int($0) } : nil,
                           defaultLabel: groupBy == .label && key != IssueRules.noLabel ? draftColumn?.name : nil,
                           openTask: openTask)
    }

    private struct Column: Identifiable {
        let key: String
        let name: String
        let items: [Issue]
        var id: String { key }
    }

    private func columns(_ all: [Issue]) -> [Column] {
        if groupBy == .who {
            let lanes = board ? shownLanes : [IssueRules.Lane.people, .backlog, .done].filter { shownLanes.contains($0) }
            return lanes.map { lane in
                Column(key: lane.rawValue, name: IssueRules.laneName(lane, who: who, team: team),
                       items: IssueRules.inLane(lane, all, order: orderBy, desc: desc))
            }
        }
        return IssueRules.groupIssues(all, groupBy, ctx, IssueRules.doneLast(cmp), empty: board && groupBy.fixed)
            .filter { $0.key != "canceled" || !$0.items.isEmpty }
            .map { Column(key: $0.key, name: IssueRules.groupName(groupBy, $0.key, store.issueList), items: $0.items) }
    }

    @ViewBuilder private func advanced(_ all: [Issue]) -> some View {
        let old = all.filter { !IssueRules.recentEnough($0, windowMs: doneWindow.ms) }
        let cols = columns(showOlder ? all : all.filter { IssueRules.recentEnough($0, windowMs: doneWindow.ms) })
        if !old.isEmpty {
            Button(showOlder ? tr(doneWindow.only) : tr("Show {n} older", ["n": old.count])) { showOlder.toggle() }
        }
        if cols.isEmpty { Text(query.isEmpty ? tr("Nothing to do.") : tr("No to-do matches.")) }
        if board {
            ScrollView(.horizontal) {
                HStack(alignment: .top, spacing: 12) {
                    ForEach(cols) { col in
                        LazyVStack(spacing: 8) {
                            heading(col)
                            if !folded.contains(col.key) { cards(col) }
                        }.frame(width: 310)
                    }
                }.padding(.horizontal, 16)
            }
            .listRowBackground(Color.clear).listRowInsets(EdgeInsets()).listRowSeparator(.hidden)
        } else {
            ForEach(cols) { col in
                Section {
                    if !folded.contains(col.key) { cards(col) }
                } header: {
                    if groupBy != .none { heading(col) }
                }
            }
        }
    }

    /// What an empty list says: nothing to do, or nothing matches the search (SearchEmptyView, docs/search.md).
    @ViewBuilder private var nothingShown: some View {
        if !searching {
            Text(tr("Nothing to do."))
                .font(.subheadline).foregroundStyle(Palette.inkMuted)
                .frame(maxWidth: .infinity, alignment: .center).padding(.vertical, 24)
                .listRowBackground(Color.clear).listRowSeparator(.hidden)
        } else {
            SearchEmptyView(query: query, things: tr("to-dos")) { query = "" }
        }
    }

    private func heading(_ col: Column) -> some View {
        HStack(spacing: 8) {
            Button {
                if folded.contains(col.key) { folded.remove(col.key) } else { folded.insert(col.key) }
            } label: {
                Image(systemName: folded.contains(col.key) ? "chevron.right" : "chevron.down")
                groupMark(col.key)
                Text(col.name).foregroundStyle(Palette.ink)
                Text(String(col.items.count)).foregroundStyle(Palette.inkFaint)
            }
            Spacer()
            Button { draftColumn = col; adding = true } label: {
                Label(tr("Add to {name}", ["name": col.name]), systemImage: "plus").labelStyle(.iconOnly).frame(width: 36, height: 36)
            }
        }
        .buttonStyle(.borderless).font(.footnote.weight(.semibold)).textCase(nil)
        .contentShape(Rectangle())
        .dropDestination(for: String.self) { values, _ in move(values, col, before: nil) }
    }

    @ViewBuilder private func cards(_ col: Column) -> some View {
        ForEach(col.items) { i in
            HStack(spacing: 2) {
                Image(systemName: "line.3.horizontal")
                    .foregroundStyle(Palette.inkFaint).frame(width: 30, height: 42)
                    .contentShape(Rectangle()).accessibilityLabel(tr("Drag to move"))
                    .draggable(dragSession + ":" + i.id + ":" + col.key)
                row(i)
            }
            .listRowBackground(Color.clear).listRowSeparator(.hidden)
            .listRowInsets(EdgeInsets(top: 0, leading: 8, bottom: 0, trailing: 16))
            .dropDestination(for: String.self) { values, _ in move(values, col, before: i.id) }
        }
        Color.clear.frame(height: 20).contentShape(Rectangle()).listRowBackground(Color.clear).listRowSeparator(.hidden)
            .dropDestination(for: String.self) { values, _ in move(values, col, before: nil) }
    }

    private func move(_ values: [String], _ col: Column, before: String?) -> Bool {
        guard let value = values.first else { return false }
        let parts = value.split(separator: ":", maxSplits: 2, omittingEmptySubsequences: false).map(String.init)
        guard parts.count == 3, parts[0] == dragSession, parts[1] != before,
              let i = shown.first(where: { $0.id == parts[1] }) else { return false }
        if parts[2] == col.key && orderBy != .manual {
            store.notice = tr("To drag into your own order, pick Display › Ordering › Manual")
            return false
        }
        let fields = IssueRules.moveFields(i, by: groupBy, from: parts[2], to: col.key, name: col.name, me: me,
                                           rows: col.items, before: before, order: orderBy)
        guard !fields.isEmpty else { return false }
        Task { _ = await store.editIssue(i, fields) }
        return true
    }

    /// The small mark in front of a group's name: its status or priority icon, a group's color.
    @ViewBuilder private func groupMark(_ key: String) -> some View {
        switch groupBy {
        case .status: StatusGlyph(status: key, size: 13)
        case .who:
            if key == "done" { StatusGlyph(status: "done", size: 13) }
            else if key == "backlog" { StatusGlyph(status: "backlog", size: 13) }
            else { Image(systemName: "person").foregroundStyle(Palette.inkMuted) }
        case .priority: PriorityGlyph(priority: Int(key) ?? 0, size: 13)
        case .group: Circle().fill(Color(personHex: store.issueList?.groups.first { $0.id == key }?.color ?? "") ?? Palette.inkFaint).frame(width: 7, height: 7)
        case .label where key != IssueRules.noLabel:
            Circle().fill(Color(personHex: store.issueList?.labels.first { $0.name.lowercased() == key }?.color ?? "") ?? Palette.inkFaint).frame(width: 7, height: 7)
        default: EmptyView()
        }
    }

    private var groupChips: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                Button { groupFilter = "all" } label: { Text(tr("All")).padding(.horizontal, 12).frame(height: 28) }
                    .buttonStyle(ChipStyle(on: groupFilter == "all"))
                if hasUngrouped {
                    Button { groupFilter = "none" } label: { Text(tr("No group")).padding(.horizontal, 12).frame(height: 28) }
                        .buttonStyle(ChipStyle(on: groupFilter == "none"))
                }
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
                Button { newGroup = true } label: { Label(tr("New group"), systemImage: "plus").labelStyle(.iconOnly).frame(width: 32, height: 32) }
                Button { tagsOpen = true } label: { Label(tr("Manage tags"), systemImage: "tag").labelStyle(.iconOnly).frame(width: 32, height: 32) }
            }
            .font(.footnote)
            .padding(.horizontal, 16)
        }
    }

    private func row(_ i: Issue) -> some View {
        // A card with room to the screen's edges (16 pt, like the group chips above it). On the left the status circle:
        // a tap picks the status (Done ticks it off), like Linear's phone app and the web's row; the rest opens the to-do.
        HStack(alignment: .top, spacing: 0) {
            if !hidden.contains("status") {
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
            }
            Button { editing = i } label: {
                IssueRow(issue: i, store: store, query: query, hidden: hidden).equatable()
                    .padding(.leading, hidden.contains("status") ? 12 : 0)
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
                Button(role: .destructive) { Task { await store.deleteIssue(i) } } label: { Label(tr("Delete"), systemImage: "trash") }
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
                if doneExpanded { ForEach(done) { simpleRow($0, others: others) } }
            } header: {
                let head = HStack(spacing: 6) {
                    Text(tr("Done")).foregroundStyle(Palette.ink)
                    Text("\(done.count)").foregroundStyle(Palette.inkFaint)
                    if !searching {
                        Image(systemName: showDone ? "chevron.down" : "chevron.right").font(.caption2.weight(.semibold)).foregroundStyle(Palette.inkFaint)
                    }
                }
                .font(.footnote.weight(.semibold))
                .textCase(nil)
                if searching {
                    head
                } else {
                    Button { withAnimation(.snappy) { showDone.toggle() } } label: { head }
                        .buttonStyle(.plain)
                        .accessibilityLabel(showDone ? tr("Hide done to-dos") : tr("Show done to-dos"))
                }
            }
        }
        if secs.isEmpty && (!searching || done.isEmpty) {
            nothingShown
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
                    Text(i.text, highlighting: query).font(.body).foregroundStyle(ticked ? Palette.inkFaint : Palette.ink).strikethrough(ticked).multilineTextAlignment(.leading)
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
                if let id = i.agentTask {
                    Button { openTask(id) } label: {
                        Label(store.task(id)?.status ?? tr("Chat"), systemImage: "bubble.left").font(.caption)
                    }.buttonStyle(.borderless)
                } else if !ticked {
                    Button {
                        Task { if let id = await store.handIssueToAgent(i) { openTask(id) } }
                    } label: { Label(tr("Let an agent do it"), systemImage: "play").labelStyle(.iconOnly).frame(width: 32, height: 32) }
                    .buttonStyle(.borderless)
                }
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
    /// The page's search: its terms are marked in the title.
    let query: String
    /// The working agent's Now line, decided when the row is made. The row does not observe the Store.
    let agentNow: String?

    let hidden: Set<String>

    @MainActor init(issue: Issue, store: Store, query: String = "", hidden: Set<String> = []) {
        self.hidden = hidden
        self.issue = issue
        self.query = query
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
        a.hidden == b.hidden && a.issue == b.issue && a.assignee == b.assignee && a.labels == b.labels && a.groupName == b.groupName
            && a.due?.text == b.due?.text && a.due?.tone == b.due?.tone && a.query == b.query && a.agentNow == b.agentNow
    }

    var body: some View {
        let closed = IssueRules.closed(issue)
        HStack(alignment: .top, spacing: 10) {
            VStack(alignment: .leading, spacing: 4) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    if !hidden.contains("task") && (issue.agentTask != nil || issue.taskId != nil) { Image(systemName: "bubble.left").accessibilityLabel(tr("Chat")) }
                    Text(issue.text, highlighting: query).font(.body).foregroundStyle(closed ? Palette.inkFaint : Palette.ink).strikethrough(issue.status == "canceled").multilineTextAlignment(.leading)
                }
                HStack(spacing: 8) {
                    // The priority only when one is set (the web's cards do the same); then Linear's key.
                    if issue.priority > 0 && !hidden.contains("priority") {
                        PriorityGlyph(priority: issue.priority, size: 11)
                    }
                    Text(issue.key).monospacedDigit().foregroundStyle(Palette.inkFaint)
                    if let assignee, !hidden.contains("assignee") {
                        Label(assignee, systemImage: "person")
                            .labelStyle(.titleAndIcon).foregroundStyle(Palette.inkMuted)
                    }
                    if let d = due, !closed, !hidden.contains("due") {
                        Text(d.text).fontWeight(.medium).foregroundStyle(TodoRules.color(d.tone))
                    }
                    ForEach(hidden.contains("labels") ? [] : labels, id: \.name) { l in
                        HStack(spacing: 3) {
                            Circle().fill(l.color).frame(width: 6, height: 6)
                            Text(l.name)
                        }
                        .foregroundStyle(Palette.inkFaint)
                    }
                    if let g = groupName, !hidden.contains("group") {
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
    @State private var withTime = false
    @State private var remind: Set<Int> = []
    @State private var namingGroup = false
    @State private var namingTag = false
    @State private var newName = ""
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
                    if due != nil { timing }
                    if pickDay {
                        DatePicker(tr("Due date"), selection: $day, displayedComponents: .date)
                            .datePickerStyle(.graphical)

                            .padding(10)
                            .raisedCard()
                    }
                    if let i = issue {
                        agentPart(i)
                        fromPart(i)
                        history(i)
                        Button(tr("Delete"), role: .destructive) {
                            dismiss()
                            Task { await store.deleteIssue(i) }
                        }.disabled(busy)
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
        .alert(tr("New group"), isPresented: $namingGroup) {
            TextField(tr("Name"), text: $newName)
            Button(tr("Add")) {
                let name = newName.trimmingCharacters(in: .whitespacesAndNewlines)
                newName = ""
                Task { if let id = await store.newIssueGroup(name) { group = id } }
            }.disabled(newName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            Button(tr("Cancel"), role: .cancel) { newName = "" }
        }
        .alert(tr("Make the tag"), isPresented: $namingTag) {
            TextField(tr("Name"), text: $newName)
            Button(tr("Add")) {
                let name = newName.trimmingCharacters(in: .whitespacesAndNewlines)
                labels.insert(store.issueList?.labels.first { $0.name.caseInsensitiveCompare(name) == .orderedSame }?.name ?? name)
                newName = ""
            }.disabled(newName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            Button(tr("Cancel"), role: .cancel) { newName = "" }
        }
        .onChange(of: day) { _, d in if due != nil { due = TodoRules.dueString(d, timed: withTime) } }
        .onChange(of: withTime) { _, timed in if due != nil { due = TodoRules.dueString(day, timed: timed) } }
        .onAppear {
            fill()
            if issue == nil { titleFocus = true }
        }
    }

    @ViewBuilder private func history(_ i: Issue) -> some View {
        if let ext = i.ext, let raw = ext.url, let url = URL(string: raw), url.scheme == "https",
           ext.github != nil || ext.linear != nil {
            Link(ext.github != nil ? tr("Open on GitHub") : tr("Open in Linear"), destination: url)
        }
        if let events = i.activity, !events.isEmpty {
            let ordered = Array(events.reversed())
            Text(tr("Activity")).font(.headline)
            ForEach(ordered.indices, id: \.self) { index in
                let event = ordered[index]
                VStack(alignment: .leading) {
                    Text(store.assigneeName(event.by) + ((event.text ?? "").isEmpty ? "" : " " + (event.text ?? "")))
                    Text(Date(timeIntervalSince1970: event.at / 1000), format: .dateTime.day().month().year().hour().minute()).foregroundStyle(Palette.inkMuted)
                }.font(.caption)
            }
        }
    }

    private var timing: some View {
        VStack {
            Toggle(tr("At a time"), isOn: $withTime)
            if withTime { DatePicker(tr("Due time"), selection: $day, displayedComponents: .hourAndMinute) }
            Menu {
                ForEach(TodoRules.steps, id: \.min) { step in
                    Toggle(isOn: Binding(get: { remind.contains(step.min) }, set: { on in
                        if on { remind.insert(step.min) } else { remind.remove(step.min) }
                    })) { Text(tr("{time} before", ["time": tr(step.label)])) }.toggleStyle(.automatic)
                }
            } label: {
                Label(tr("Remind me") + (remind.isEmpty ? "" : " (\(remind.count))"), systemImage: "bell")
            }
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
                    Button { setDue(TodoRules.nextMonday(Date())) } label: { Label(tr("Next Monday"), systemImage: "calendar") }
                    Button { pickDay = true; if due == nil { setDue(day) } } label: { Label(tr("Pick a date…"), systemImage: "calendar.badge.plus") }
                    if due != nil {
                        Button(role: .destructive) { due = nil; pickDay = false; withTime = false; remind = [] } label: { Label(tr("No due date"), systemImage: "xmark") }
                    }
                } label: {
                    if let d = due {
                        let l = TodoRules.label(d)
                        chip("calendar", l.text, tint: TodoRules.color(l.tone))
                    } else {
                        chip("calendar", tr("Due date"), faint: true)
                    }
                }
                Group {
                    Menu {
                        Button(tr("New group…")) { namingGroup = true }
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
                if !simple, let all = store.issueList?.labels {
                    Menu {
                        Button(tr("New tag")) { namingTag = true }.disabled(labels.count >= 12)
                        ForEach(all.map(\.name) + labels.subtracting(all.map(\.name)).sorted(), id: \.self) { name in
                            Toggle(isOn: Binding(get: { labels.contains(name) }, set: { on in if on { labels.insert(name) } else { labels.remove(name) } })) { Text(name) }.disabled(!labels.contains(name) && labels.count >= 12)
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
        day = TodoRules.changingDay(day, to: d)
        due = TodoRules.dueString(day, timed: withTime)
    }

    // MARK: Let an agent do it

    /// An open to-do: "Let an agent do it" (a new task does it and ticks it when done), or the agent's task while one
    /// works on it (web/Todos.tsx).
    @ViewBuilder private func agentPart(_ i: Issue) -> some View {
        if let agent = i.agentTask {
            actionRow("bubble.left.and.text.bubble.right", tr("Open the agent's chat")) { dismiss(); openTask(agent) }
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
        if let from = i.taskId {
            actionRow("arrow.uturn.backward", tr("Open the chat it came from")) { dismiss(); openTask(from) }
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
        withTime = i.due?.contains("T") == true
        remind = Set(i.remind ?? [])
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
            "remind": due == nil ? [] : remind.sorted(by: >),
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
            if remind != Set(i.remind ?? []) { changed["remind"] = fields["remind"] }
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

private struct IssueTags: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    @State private var original: IssueLabel?
    @State private var name = ""
    @State private var color = TodoImportWords.colors[0]
    @State private var busy = false
    @State private var error: String?
    @State private var deleting = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField(tr("Name"), text: $name)
                    HStack {
                        ForEach(TodoImportWords.colors, id: \.self) { c in
                            Button { color = c } label: {
                                Circle().fill(Color(personHex: c) ?? Palette.inkMuted).frame(width: 26, height: 26)
                                    .overlay { if color == c { Image(systemName: "checkmark").foregroundStyle(.white) } }
                            }.buttonStyle(.borderless).accessibilityLabel(c)
                        }
                    }
                    if let error { Text(error).foregroundStyle(Palette.danger) }
                    Button(original == nil ? tr("Make the tag") : tr("Save")) {
                        change(IssueLabel(name: name.trimmingCharacters(in: .whitespacesAndNewlines), color: color))
                    }.disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    if original != nil {
                        Button(tr("Delete"), role: .destructive) { deleting = true }
                        Button(tr("New tag")) { original = nil; name = ""; error = nil }
                    }
                }
                Section {
                    ForEach(store.issueList?.labels ?? [], id: \.name) { tag in
                        Button {
                            original = tag; name = tag.name; color = tag.color; error = nil
                        } label: {
                            Label(tag.name, systemImage: "tag.fill").foregroundStyle(Color(personHex: tag.color) ?? Palette.ink)
                        }
                    }
                }
            }
            .confirmationDialog(tr("Delete"), isPresented: $deleting, titleVisibility: .visible) {
                Button(tr("Delete"), role: .destructive) { change(nil) }
            }
            .disabled(busy)
            .navigationTitle(tr("Manage tags"))
            .toolbar { Button(tr("Close")) { dismiss() } }
        }
    }

    private func change(_ tag: IssueLabel?) {
        busy = true
        Task {
            do { try await store.changeTag(original, to: tag); dismiss() }
            catch { self.error = error.localizedDescription; busy = false }
        }
    }
}
