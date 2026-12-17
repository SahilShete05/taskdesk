import SwiftUI

/// The to-do list on the phone (docs/todos.md): own to-dos and the open to-dos of my done cards in one list by due date
/// (Overdue, Today, Next 7 days, Later, No date), group chips to filter, a tap opens the editor. The rules match
/// web/todos.ts (a day without a time is due at 9:00; the due time itself always reminds).
enum TodoRules {
    static let dayTime = (9, 0)
    static let steps: [(min: Int, label: String)] = [(15, "15 min"), (60, "1 hour"), (180, "3 hours"), (1440, "1 day"), (2880, "2 days"), (10080, "1 week")]
    enum Tone { case overdue, today, soon, later }
    static let buckets = ["Overdue", "Today", "Next 7 days", "Later", "No date"]
    /// The other grouping, by priority (web/todos.ts PRIO_BUCKETS): urgent first, none last.
    static let prioBuckets = ["Urgent", "High", "Medium", "Low", "No priority"]
    static func prioBucket(_ p: Int) -> String { (1...4).contains(p) ? prioBuckets[p - 1] : "No priority" }

    static func parts(_ due: String) -> DateComponents? {
        let p = due.split(separator: "T")
        let d = p[0].split(separator: "-").compactMap { Int($0) }
        guard d.count == 3 else { return nil }
        var c = DateComponents(year: d[0], month: d[1], day: d[2], hour: dayTime.0, minute: dayTime.1)
        if p.count == 2 {
            let t = p[1].split(separator: ":").compactMap { Int($0) }
            if t.count == 2 { c.hour = t[0]; c.minute = t[1] }
        }
        return c
    }
    static func hasTime(_ due: String) -> Bool { due.contains("T") }
    static func date(_ due: String) -> Date? { parts(due).flatMap { Calendar.current.date(from: $0) } }

    /// Date formatters by locale, time zone and format: making one is slow, and the to-do and issue lists ask for a
    /// label per row on every redraw. Only used on the main thread (the views).
    private static var formatters: [String: DateFormatter] = [:]
    private static func formatter(_ format: String, _ locale: Locale) -> DateFormatter {
        let zone = TimeZone.current
        let key = "\(locale.identifier)|\(zone.identifier)|\(format)"
        if let f = formatters[key] { return f }
        let f = DateFormatter()
        f.locale = locale
        f.timeZone = zone
        f.dateFormat = format
        formatters[key] = f
        return f
    }

    static func label(_ due: String, now: Date = Date()) -> (text: String, tone: Tone) {
        guard let d = date(due) else { return (due, .later) }
        return label(due, at: d, now: now)
    }

    /// The label of a due date already parsed (`d` = `date(due)`).
    static func label(_ due: String, at d: Date, now: Date = Date()) -> (text: String, tone: Tone) {
        let cal = Calendar.current
        let days = daysAway(d, now: now)
        // Day and month names in the app's language (English as before: en_US_POSIX, like the web and Android, TodoRules.kt).
        let german = L10n.shared.lang == .de
        let locale = german ? L10n.shared.locale : Locale(identifier: "en_US_POSIX")
        let time = hasTime(due) ? " \(formatter("HH:mm", locale).string(from: d))" : ""
        let overdue = hasTime(due) ? d < now : days < 0
        if overdue {
            if days < 0 { return (days == -1 ? tr("Yesterday") + time : tr("{n} days overdue", ["n": -days]), .overdue) }
            return (tr("Today") + time, .overdue)
        }
        if days == 0 { return (tr("Today") + time, .today) }
        if days == 1 { return (tr("Tomorrow") + time, .soon) }
        if days < 7 { return ("\(formatter("EEE", locale).string(from: d))\(time)", days <= 3 ? .soon : .later) }
        let format = cal.component(.year, from: d) == cal.component(.year, from: now) ? (german ? "d. MMM" : "d MMM") : (german ? "d. MMM yyyy" : "d MMM yyyy")
        return ("\(formatter(format, locale).string(from: d))\(time)", .later)
    }

    /// Calendar days from today to `d`: 0 today, 1 tomorrow, -1 yesterday.
    static func daysAway(_ d: Date, now: Date) -> Int {
        let cal = Calendar.current
        return cal.dateComponents([.day], from: cal.startOfDay(for: now), to: cal.startOfDay(for: d)).day ?? 0
    }

    /// Which heading a to-do sorts under: by calendar day, like its label, so a day is never split in two.
    static func bucket(_ due: String?, now: Date = Date()) -> String {
        guard let due, let d = date(due) else { return "No date" }
        switch label(due, at: d, now: now).tone {
        case .overdue: return "Overdue"
        case .today: return "Today"
        default: return daysAway(d, now: now) < 7 ? "Next 7 days" : "Later"
        }
    }

    static func color(_ tone: Tone) -> Color {
        switch tone {
        case .overdue: return Palette.danger
        case .today: return Color(hex: 0xB45309, dark: 0xF59E0B)
        case .soon: return Palette.inkMuted
        case .later: return Palette.inkFaint
        }
    }

    static func changingDay(_ date: Date, to day: Date) -> Date {
        let c = Calendar.current.dateComponents([.hour, .minute], from: date)
        return Calendar.current.date(bySettingHour: c.hour ?? 9, minute: c.minute ?? 0, second: 0, of: day) ?? day
    }
    static func nextMonday(_ date: Date) -> Date {
        let days = (8 - Calendar.current.component(.weekday, from: date)) % 7 + 1
        return Calendar.current.date(byAdding: .day, value: days, to: date) ?? date
    }
    static func dueString(_ date: Date, timed: Bool) -> String {
        let c = Calendar.current.dateComponents([.hour, .minute], from: date)
        return dayString(date) + (timed ? String(format: "T%02d:%02d", c.hour ?? 0, c.minute ?? 0) : "")
    }
    static func dayString(_ d: Date) -> String {
        let c = Calendar.current.dateComponents([.year, .month, .day], from: d)
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    }
}

/// One row of the list: an own to-do or a done card's to-do.
struct TodoEntry: Identifiable, Equatable {
    var id: String
    var text: String
    var notes: String?
    var due: String?
    var remind: [Int]
    var group: String?
    var at: Double
    var own: OwnTodo?
    var task: TaskItem?
    var index: Int?
    /// The task an agent does it in ("Let an agent do it").
    var agentTask: String? = nil
    /// 0 none, 1 urgent … 4 low (own to-dos; a done card's have none).
    var priority: Int = 0
}

extension Store {
    /// My open to-dos, own and from done cards, earliest due first; the ones without a date after them, newest first.
    /// Read through `Store.todoEntries`, which keeps the result until the list or the to-dos change.
    func makeTodoEntries() -> [TodoEntry] {
        var out = ownTodos.filter { $0.done != true }.map { TodoEntry(id: "own:\($0.id)", text: $0.text, notes: $0.notes, due: $0.due, remind: $0.remind ?? [], group: $0.group, at: $0.at, own: $0, task: $0.taskId.flatMap { task($0) }, agentTask: $0.agentTask, priority: $0.priority ?? 0) }
        for t in tasks where !isTeammates(t) {
            for td in t.openTodos ?? [] {
                out.append(TodoEntry(id: "\(t.id)#\(td.i)", text: td.text, due: td.due, remind: td.remind ?? [], group: td.group, at: t.updatedAt, task: t, index: td.i, agentTask: td.agentTask))
            }
        }
        // Each due date parsed once, not on every comparison.
        return out.map { (e: $0, d: $0.due.flatMap(TodoRules.date)) }.sorted { a, b in
            switch (a.d, b.d) {
            case let (x?, y?): return x == y ? a.e.at > b.e.at : x < y
            case (.some, nil): return true
            case (nil, .some): return false
            default: return a.e.at > b.e.at
            }
        }.map(\.e)
    }
    var doneOwnTodos: [OwnTodo] { ownTodos.filter { $0.done == true }.sorted { ($0.doneAt ?? 0) > ($1.doneAt ?? 0) } }
    func todoGroup(_ id: String?) -> TodoGroup? { todoGroups.first { $0.id == id } }

    /// Saves the editor's fields: own to-dos through /api/todos, a card's to-do through its task's `todo` action.
    func saveTodo(_ entry: TodoEntry?, _ fields: [String: Any]) async -> Bool {
        guard let api else { return false }
        do {
            if let e = entry, let t = e.task, let i = e.index, e.own == nil {
                var body = fields
                body["index"] = i
                body.removeValue(forKey: "notes")
                try await api.action(t.id, "todo", body: body)
            } else if let own = entry?.own {
                try await api.editTodo(own.id, fields)
            } else {
                try await api.addTodo(fields)
            }
            await refresh()
            return true
        } catch {
            notice = error.localizedDescription
            return false
        }
    }

    /// The live task an agent does this to-do in: in the list and not archived.
    func agentTask(of e: TodoEntry) -> TaskItem? { e.agentTask.flatMap { task($0) }.flatMap { $0.status == "archived" ? nil : $0 } }

    /// "Let an agent do it" (web/Todos.tsx): a new task does the to-do and ticks it when done. Returns its id to open.
    func handTodoToAgent(_ e: TodoEntry, note: String? = nil) async -> String? {
        guard let api else { return nil }
        let todo: [String: Any]
        if let own = e.own { todo = ["id": own.id] }
        else if let t = e.task, let i = e.index { todo = ["task": t.id, "index": i] }
        else { return nil }
        do {
            let t = try await api.todoTask(todo, note: note)
            await refresh()
            return t.id
        } catch {
            notice = error.localizedDescription
            return nil
        }
    }

    func tickTodo(_ e: TodoEntry, done: Bool) async {
        guard let api else { return }
        do {
            if let own = e.own { try await api.editTodo(own.id, ["done": done]) }
            else if let t = e.task, let i = e.index { try await api.action(t.id, "todo", body: ["index": i, "done": done]) }
        } catch { notice = error.localizedDescription }
        await refresh()
    }
}

/// A small coloured dot and the group's name.
struct GroupTag: View {
    let group: TodoGroup
    var body: some View {
        HStack(spacing: 4) {
            Circle().fill(Color(personHex: group.color) ?? Palette.inkFaint).frame(width: 7, height: 7)
            Text(group.name)
        }
    }
}

/// The chips above the list: All, each group, and + for a new one. The filter is remembered on this device.
struct TodoGroupChips: View {
    @EnvironmentObject var store: Store
    @Binding var filter: String
    @State private var adding = false
    @State private var name = ""

    @State private var changing: TodoGroup?
    private func saveGroup(_ group: TodoGroup, name: String, color: String) {
        Task {
            guard let api = store.api else { return }
            do {
                try await api.editTodoGroup(group.id, name: name, color: color)
                await store.refresh()
                store.issueUndo(tr("Saved")) { api in
                    try await api.editTodoGroup(group.id, name: group.name, color: group.color)
                    await store.refresh()
                }
            } catch { store.notice = error.localizedDescription }
        }
    }

    init(filter: Binding<String>) { _filter = filter }

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                chip(tr("All"), on: filter == "all") { filter = "all" }
                ForEach(store.todoGroups) { g in
                    Button { filter = filter == g.id ? "all" : g.id } label: { GroupTag(group: g).padding(.horizontal, 10).frame(height: 28) }
                        .buttonStyle(ChipStyle(on: filter == g.id))
                        .contextMenu {
                            Button(tr("Rename")) { changing = g; name = g.name }
                            Button(tr("Next colour")) {
                                let colors = TodoImportWords.colors
                                let next = ((colors.firstIndex(of: g.color) ?? -1) + 1) % colors.count
                                saveGroup(g, name: g.name, color: colors[next])
                            }
                            Button(role: .destructive) { Task { try? await store.api?.deleteTodoGroup(g.id); if filter == g.id { filter = "all" }; await store.refresh() } } label: { Label(tr("Remove group (its to-dos stay)"), systemImage: "trash") }
                        }
                }
                Button { adding = true } label: { Image(systemName: "plus").padding(.horizontal, 10).frame(height: 28) }
                    .buttonStyle(ChipStyle(on: false)).accessibilityLabel(tr("New group"))
            }
            .font(.footnote)
            .padding(.horizontal, 16)
        }
        .alert(tr("Rename"), isPresented: Binding(get: { changing != nil }, set: { if !$0 { changing = nil } }), presenting: changing) { g in
            TextField(tr("Name"), text: $name)
            Button(tr("Save")) { saveGroup(g, name: name, color: g.color); name = "" }
                .disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            Button(tr("Cancel"), role: .cancel) { name = "" }
        }
        .alert(tr("New group"), isPresented: $adding) {
            TextField(tr("Name, e.g. Private"), text: $name)
            Button(tr("Add")) {
                let n = name.trimmingCharacters(in: .whitespaces)
                name = ""
                guard !n.isEmpty else { return }
                Task { if let g = try? await store.api?.addTodoGroup(n) { filter = g.id }; await store.refresh() }
            }
            Button(tr("Cancel"), role: .cancel) { name = "" }
        }
    }

    private func chip(_ text: String, on: Bool, _ tap: @escaping () -> Void) -> some View {
        Button(action: tap) { Text(text).padding(.horizontal, 12).frame(height: 28) }.buttonStyle(ChipStyle(on: on))
    }
}

struct ChipStyle: ButtonStyle {
    var on: Bool
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .foregroundStyle(on ? Palette.onInk : Palette.inkMuted)
            .background(on ? Palette.ink : Palette.surfaceStrong, in: Capsule())
            .opacity(configuration.isPressed ? 0.7 : 1)
            .contentShape(.hoverEffect, Capsule())
            .hoverEffect(.highlight)
    }
}

/// The editor: text, notes (own to-dos), group, due date (with or without a time) and the reminder steps.
struct TodoEditor: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    let entry: TodoEntry?
    var defaultGroup: String?
    var openTask: ((String) -> Void)?

    @State private var text = ""
    @State private var notes = ""
    @State private var group: String?
    @State private var hasDue = false
    @State private var withTime = false
    @State private var date = Date()
    @State private var remind: Set<Int> = []
    @State private var busy = false
    @State private var newGroup = false
    @State private var groupName = ""

    init(entry: TodoEntry?, defaultGroup: String? = nil, openTask: ((String) -> Void)? = nil) {
        self.entry = entry
        self.defaultGroup = defaultGroup
        self.openTask = openTask
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField(tr("What needs doing"), text: $text, axis: .vertical)
                    if entry?.own != nil || entry == nil {
                        TextField(tr("Notes"), text: $notes, axis: .vertical).foregroundStyle(Palette.inkMuted)
                    }
                }
                Section(tr("Group")) {
                    Picker(tr("Group"), selection: $group) {
                        Text(tr("None")).tag(String?.none)
                        ForEach(store.todoGroups) { g in GroupTag(group: g).tag(Optional(g.id)) }
                    }
                    Button(tr("New group…")) { newGroup = true }
                }
                Section {
                    HStack {
                        Button(tr("Today")) { quickDay(Date()) }
                        Button(tr("Tomorrow")) { quickDay(Calendar.current.date(byAdding: .day, value: 1, to: Date())!) }
                        Button(tr("Next Monday")) { quickDay(TodoRules.nextMonday(Date())) }
                    }.buttonStyle(.borderless)
                    Toggle(tr("Due date"), isOn: $hasDue.animation())
                    if hasDue {
                        DatePicker(tr("Day"), selection: $date, displayedComponents: .date)
                        Toggle(tr("At a time"), isOn: $withTime.animation())
                        if withTime { DatePicker(tr("Time"), selection: $date, displayedComponents: .hourAndMinute) }
                    }
                } footer: {
                    if hasDue { Text(withTime ? tr("Due at this time.") : tr("Due that day at 9:00.")) }
                }
                if hasDue {
                    Section {
                        ForEach(TodoRules.steps, id: \.min) { s in
                            Button {
                                if remind.contains(s.min) { remind.remove(s.min) } else { remind.insert(s.min) }
                            } label: {
                                HStack {
                                    Text(tr("{time} before", ["time": tr(s.label)])).foregroundStyle(Palette.ink)
                                    Spacer()
                                    if remind.contains(s.min) { Image(systemName: "checkmark").foregroundStyle(Palette.ink) }
                                }
                            }
                        }
                    } header: { Text(tr("Remind me")) } footer: { Text(tr("A notification at the due time, and at each step you pick.")) }
                }
                if let e = entry {
                    Section {
                        if let openTask {
                            if let agent = store.agentTask(of: e) {
                                Button(tr("Open the agent's chat")) { dismiss(); openTask(agent.id) }
                            } else {
                                Button {
                                    Task { await handOff(e) }
                                } label: { Label(tr("Let an agent do it"), systemImage: "play") }
                                .disabled(busy)
                            }
                        }
                        if let t = e.task, let openTask {
                            Button(tr("Open the chat")) { dismiss(); openTask(t.id) }
                        }
                        if let own = e.own {
                            Button(tr("Delete"), role: .destructive) {
                                Task { try? await store.api?.deleteTodo(own.id); await store.refresh(); dismiss() }
                            }
                        }
                    } footer: {
                        VStack(alignment: .leading, spacing: 4) {
                            if store.agentTask(of: e) == nil && openTask != nil {
                                Text(e.own == nil ? tr("A new chat does this to-do and ticks it when done.") : tr("A new chat does this to-do and ticks it when done; the notes go along."))
                            }
                            if e.own == nil, let t = e.task { Text(tr("From the done card of “{title}”.", ["title": t.title])) }
                        }
                    }
                }
            }
            .navigationTitle(entry == nil ? tr("New to-do") : tr("To-do"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(tr("Cancel")) { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(entry == nil ? tr("Add") : tr("Save")) { Task { await save() } }.disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || busy)
                }
            }
            .alert(tr("New group"), isPresented: $newGroup) {
                TextField(tr("Name"), text: $groupName)
                Button(tr("Add")) {
                    let n = groupName.trimmingCharacters(in: .whitespaces)
                    groupName = ""
                    guard !n.isEmpty else { return }
                    Task { if let g = try? await store.api?.addTodoGroup(n) { store.todoGroups.append(g); group = g.id } }
                }
                Button(tr("Cancel"), role: .cancel) { groupName = "" }
            }
        }
        .onAppear(perform: fill)
    }

    private func fill() {
        guard let e = entry else { group = defaultGroup; return }
        text = e.text
        notes = e.notes ?? ""
        group = e.group
        remind = Set(e.remind)
        if let due = e.due, let d = TodoRules.date(due) {
            hasDue = true
            withTime = TodoRules.hasTime(due)
            date = d
        }
    }

    /// Hands it to a new task and opens that task. Changed notes of an own to-do go along (the web does the same).
    private func handOff(_ e: TodoEntry) async {
        busy = true
        defer { busy = false }
        let changed = notes.trimmingCharacters(in: .whitespacesAndNewlines) != (e.notes ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard let id = await store.handTodoToAgent(e, note: e.own != nil && changed ? notes : nil) else { return }
        dismiss()
        openTask?(id)
    }

    private func quickDay(_ day: Date) {
        hasDue = true
        date = TodoRules.changingDay(date, to: day)
    }

    private func save() async {
        busy = true
        var due: Any = NSNull()
        if hasDue {
            let day = TodoRules.dayString(date)
            if withTime {
                let c = Calendar.current.dateComponents([.hour, .minute], from: date)
                due = String(format: "%@T%02d:%02d", day, c.hour ?? 0, c.minute ?? 0)
            } else { due = day }
        }
        var fields: [String: Any] = [
            "text": text.trimmingCharacters(in: .whitespacesAndNewlines),
            "group": group.map { $0 as Any } ?? NSNull(),
            "due": due,
            "remind": hasDue ? Array(remind).sorted(by: >) : [],
        ]
        if entry?.own != nil || entry == nil { fields["notes"] = notes }
        if await store.saveTodo(entry, fields) { dismiss() }
        busy = false
    }
}

/// One row: the box ticks it, the text, then due date (coloured by how urgent), a bell when it has reminder steps,
/// the group and, for a card's to-do, the task's title. A tap opens the editor.
struct TodoRowView: View {
    let entry: TodoEntry
    let group: TodoGroup?
    var done = false
    let tick: () -> Void

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Button(action: tick) {
                Checkbox(on: done)
                    .frame(minWidth: 28, minHeight: 28).contentShape(Rectangle())
            }
            .buttonStyle(.borderless)
            .accessibilityLabel(done ? tr("Not done: {text}", ["text": entry.text]) : tr("Done: {text}", ["text": entry.text]))
            VStack(alignment: .leading, spacing: 4) {
                Text(entry.text).font(.body).foregroundStyle(done ? Palette.inkFaint : Palette.ink).strikethrough(done).multilineTextAlignment(.leading)
                let due = entry.due.map { TodoRules.label($0) }
                if due != nil || group != nil || entry.priority > 0 || (entry.task != nil && entry.own == nil) {
                    HStack(spacing: 8) {
                        if let due, !done {
                            HStack(spacing: 3) {
                                Text(due.text).fontWeight(.medium)
                                if !entry.remind.isEmpty { Image(systemName: "bell").font(.caption2) }
                            }
                            .foregroundStyle(TodoRules.color(due.tone))
                        }
                        // The priority, like the To-dos page's rows (urgent spelled out in red).
                        if entry.priority > 0 && !done {
                            HStack(spacing: 3) {
                                PriorityGlyph(priority: entry.priority, size: 11)
                                if entry.priority == 1 { Text(tr("Urgent")).fontWeight(.medium) }
                            }
                            .foregroundStyle(entry.priority == 1 ? Palette.danger : Palette.inkMuted)
                            .accessibilityLabel(tr(IssueRules.priorities[entry.priority]))
                        }
                        if let group { GroupTag(group: group).foregroundStyle(Palette.inkFaint) }
                        if let t = entry.task, entry.own == nil { Text(IssueKey.split(t.title).title).foregroundStyle(Palette.inkFaint).lineLimit(1) }
                    }
                    .font(.caption)
                }
            }
            Spacer(minLength: 0)
        }
        .contentShape(Rectangle())
    }
}
