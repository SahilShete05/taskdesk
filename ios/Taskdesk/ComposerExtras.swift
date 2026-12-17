import SwiftUI

/// Repeat a task on a schedule without writing a cron (matches web/repeat.ts).
struct RepeatSchedule: Equatable {
    enum Kind: String, CaseIterable, Identifiable {
        case off, day, weekday, week, month, cron
        var id: String { rawValue }
        var label: String {
            switch self {
            case .off: return tr("Off")
            case .day: return tr("Every day")
            case .weekday: return tr("Every weekday")
            case .week: return tr("Every week")
            case .month: return tr("Every month")
            case .cron: return tr("Custom (cron)")
            }
        }
    }

    var kind: Kind
    var hour: Int
    var minute: Int
    /// 0 = Sunday ... 6 = Saturday
    var weekday: Int
    /// 1...28
    var dayOfMonth: Int
    var cron: String

    static let off = RepeatSchedule(kind: .off, hour: 9, minute: 0, weekday: 1, dayOfMonth: 1, cron: "0 9 * * 1-5")
    static let weekdayDefault = RepeatSchedule(kind: .weekday, hour: 9, minute: 0, weekday: 1, dayOfMonth: 1, cron: "0 9 * * 1-5")
    static let weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
    static let weekdayOrder = [1, 2, 3, 4, 5, 6, 0]

    func toCron() -> String? {
        switch kind {
        case .off: return nil
        case .cron:
            let c = cron.trimmingCharacters(in: .whitespacesAndNewlines)
                .split(whereSeparator: \.isWhitespace).joined(separator: " ")
            return c.isEmpty ? nil : c
        case .day: return "\(minute) \(hour) * * *"
        case .weekday: return "\(minute) \(hour) * * 1-5"
        case .week: return "\(minute) \(hour) * * \(min(6, max(0, weekday)))"
        case .month: return "\(minute) \(hour) \(min(28, max(1, dayOfMonth))) * *"
        }
    }

    static func fromCron(_ raw: String) -> RepeatSchedule {
        let c = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            .split(whereSeparator: \.isWhitespace).joined(separator: " ")
        let f = c.split(separator: " ").map(String.init)
        var base = RepeatSchedule(kind: .cron, hour: 9, minute: 0, weekday: 1, dayOfMonth: 1, cron: c)
        guard f.count == 5, let m = Int(f[0]), let h = Int(f[1]), f[3] == "*",
              f[0].allSatisfy(\.isNumber), f[1].allSatisfy(\.isNumber),
              m >= 0, m <= 59, h >= 0, h <= 23 else { return base }
        base.hour = h
        base.minute = m
        let dom = f[2], dow = f[4]
        if dom == "*" && dow == "*" { base.kind = .day; return base }
        if dom == "*" && dow == "1-5" { base.kind = .weekday; return base }
        if dom == "*", dow.count == 1, let d = Int(dow), d >= 0, d <= 7 {
            base.kind = .week; base.weekday = d % 7; return base
        }
        if dow == "*", dom.allSatisfy(\.isNumber), let d = Int(dom), d >= 1, d <= 28 {
            base.kind = .month; base.dayOfMonth = d; return base
        }
        return base
    }

    static func cronProblem(_ raw: String) -> String? {
        let f = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            .split(whereSeparator: \.isWhitespace).map(String.init)
        if f.count != 5 { return tr("Use 5 fields: minute hour day-of-month month day-of-week.") }
        let minField = f[0]
        if !minField.allSatisfy(\.isNumber) || (Int(minField) ?? 99) > 59 {
            return tr("A schedule runs at most once an hour (use one minute, e.g. 0).")
        }
        if f[2].allSatisfy(\.isNumber) && f[3].allSatisfy(\.isNumber) && f[4] == "*" {
            return tr("This cron fires on one date only. Set a reminder instead.")
        }
        return nil
    }

    var problem: String? {
        kind == .cron ? Self.cronProblem(cron) : nil
    }

    var timeText: String {
        String(format: "%d:%02d", hour, minute)
    }

    var words: String {
        switch kind {
        case .off: return tr("Off")
        case .cron: return Self.cronWords(cron)
        case .day: return tr("Every day {time}", ["time": timeText])
        case .weekday: return tr("Every weekday {time}", ["time": timeText])
        case .week:
            let day = tr(Self.weekdays[safe: weekday] ?? "week")
            return tr("Every {day} {time}", ["day": day, "time": timeText])
        case .month:
            let n = dayOfMonth
            let ord: String
            if n % 100 >= 11 && n % 100 <= 13 { ord = tr("{n}th", ["n": n]) }
            else {
                switch n % 10 {
                case 1: ord = tr("{n}st", ["n": n])
                case 2: ord = tr("{n}nd", ["n": n])
                case 3: ord = tr("{n}rd", ["n": n])
                default: ord = tr("{n}th", ["n": n])
                }
            }
            return tr("Every month on the {date} {time}", ["date": ord, "time": timeText])
        }
    }

    static func cronWords(_ raw: String) -> String {
        let c = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            .split(whereSeparator: \.isWhitespace).joined(separator: " ")
        let parsed = fromCron(c)
        if parsed.kind != .cron { return parsed.words }
        let f = c.split(separator: " ").map(String.init)
        if f.count == 5, f[0].allSatisfy(\.isNumber), let m = Int(f[0]), f.dropFirst().allSatisfy({ $0 == "*" }) {
            return tr("Every hour at :{min}", ["min": String(format: "%02d", m)])
        }
        return tr("Custom: {cron}", ["cron": c])
    }
}

/// Sheet to pick or edit a schedule (New chat's Repeat and Scheduled / Chat details Edit schedule).
struct RepeatPickerSheet: View {
    let initial: RepeatSchedule
    var edit = false
    let onSave: (RepeatSchedule) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var value: RepeatSchedule

    init(initial: RepeatSchedule, edit: Bool = false, onSave: @escaping (RepeatSchedule) -> Void) {
        self.initial = initial
        self.edit = edit
        self.onSave = onSave
        let start = edit && initial.kind == .off ? RepeatSchedule.weekdayDefault : initial
        _value = State(initialValue: start)
    }

    private var kinds: [RepeatSchedule.Kind] {
        edit ? RepeatSchedule.Kind.allCases.filter { $0 != .off } : RepeatSchedule.Kind.allCases
    }

    private var timeBinding: Binding<Date> {
        Binding(
            get: {
                Calendar.current.date(from: DateComponents(hour: value.hour, minute: value.minute)) ?? Date()
            },
            set: { date in
                let c = Calendar.current.dateComponents([.hour, .minute], from: date)
                value.hour = c.hour ?? 9
                value.minute = c.minute ?? 0
            }
        )
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    ForEach(kinds) { kind in
                        Button {
                            value.kind = kind
                        } label: {
                            HStack {
                                Text(kind.label).foregroundStyle(Palette.ink)
                                Spacer()
                                if value.kind == kind {
                                    Image(systemName: "checkmark").foregroundStyle(Palette.ink)
                                }
                            }
                        }
                    }
                }
                if value.kind != .off {
                    Section {
                        if value.kind == .cron {
                            TextField("0 9 * * 1-5", text: $value.cron)
                                .font(.body.monospaced())
                                .autocorrectionDisabled()
                                .textInputAutocapitalization(.never)
                        } else {
                            if value.kind == .week {
                                Picker(tr("Day"), selection: $value.weekday) {
                                    ForEach(RepeatSchedule.weekdayOrder, id: \.self) { d in
                                        Text(tr(RepeatSchedule.weekdays[d])).tag(d)
                                    }
                                }
                            }
                            if value.kind == .month {
                                Picker(tr("Day of the month"), selection: $value.dayOfMonth) {
                                    ForEach(1 ... 28, id: \.self) { d in
                                        Text("\(d)").tag(d)
                                    }
                                }
                            }
                            DatePicker(tr("Time"), selection: timeBinding, displayedComponents: .hourAndMinute)
                        }
                    } footer: {
                        if let problem = value.problem {
                            Text(problem).foregroundStyle(Palette.danger)
                        } else if value.kind == .cron {
                            Text(tr("Cron, local time"))
                        } else {
                            Text(edit ? value.words : "\(value.words) · \(tr("first run now"))")
                        }
                    }
                }
            }
            .navigationTitle(edit ? tr("Edit schedule") : tr("Repeat"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(tr("Cancel")) { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(tr("Done")) {
                        onSave(value)
                        dismiss()
                    }
                    .disabled(value.problem != nil)
                }
            }
        }
    }
}

/// Pure rules for `@` folder references in the composer (matches web/folderrefs.ts).
enum FolderRefRules {
    static func atTrigger(_ text: String) -> Bool {
        guard text.last == "@" else { return false }
        let before = text.dropLast()
        return before.isEmpty || before.last?.isWhitespace == true
    }

    static func folderLabel(_ path: String) -> String {
        var trimmed = path
        while trimmed.hasSuffix("/") { trimmed.removeLast() }
        return "@\(trimmed)/"
    }

    static func homePath(_ path: String) -> String {
        for prefix in ["/Users/", "/home/"] {
            if path.hasPrefix(prefix) {
                let rest = path.dropFirst(prefix.count)
                if let slash = rest.firstIndex(of: "/") {
                    return "~" + rest[slash...]
                }
                return "~"
            }
        }
        return path
    }

    static func insertFolder(_ text: String, label: String, replaceTrailingAt: Bool) -> String {
        var base = text
        if replaceTrailingAt && base.hasSuffix("@") { base.removeLast() }
        let lead = (!base.isEmpty && base.last?.isWhitespace == false) ? " " : ""
        return base + lead + label + " "
    }

    static func matchFolders(_ paths: [String], query: String, max: Int = 60) -> [String] {
        let words = query.lowercased().split { $0.isWhitespace || $0 == "/" }.map(String.init)
        if words.isEmpty { return Array(paths.prefix(max)) }
        let last = words[words.count - 1]
        let hits = paths.filter { p in
            let l = p.lowercased()
            return words.allSatisfy { l.contains($0) }
        }
        let ranked = hits.enumerated().sorted { a, b in
            let ra = rank(a.element, last: last), rb = rank(b.element, last: last)
            return ra != rb ? ra < rb : a.offset < b.offset
        }
        return ranked.prefix(max).map(\.element)
    }

    private static func rank(_ path: String, last: String) -> Int {
        let name = path.split(separator: "/").last.map { $0.lowercased() } ?? ""
        let bucket = name.hasPrefix(last) ? 0 : name.contains(last) ? 1 : 2
        return bucket * 100 + path.split(separator: "/").count
    }
}

/// Sheet to pick a folder reference (`@<path>/`) in the chat or new-chat composer.
struct FolderRefPicker: View {
    let api: API
    let base: String
    let onPick: (String) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    @State private var subs: [String]?
    @State private var others: [String] = []

    private var baseName: String {
        let clean = base.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        return clean.split(separator: "/").last.map(String.init) ?? base
    }

    var body: some View {
        NavigationStack {
            List {
                if subs == nil {
                    SkeletonRows(count: 4)
                } else {
                    let inside = FolderRefRules.matchFolders(subs ?? [], query: query)
                    let out = FolderRefRules.matchFolders(others.map(FolderRefRules.homePath), query: query, max: 20)
                    if inside.isEmpty && out.isEmpty {
                        Text(query.isEmpty ? tr("No folders here.") : tr("No folder matches."))
                            .foregroundStyle(Palette.inkFaint)
                    }
                    if !inside.isEmpty {
                        Section(tr("In {folder}", ["folder": baseName])) {
                            ForEach(inside, id: \.self) { path in folderRow(path) }
                        }
                    }
                    if !out.isEmpty {
                        Section(tr("Other folders")) {
                            ForEach(out, id: \.self) { path in folderRow(path) }
                        }
                    }
                }
            }
            .searchable(text: $query, prompt: tr("Reference a folder: type to search"))
            .navigationTitle(tr("Reference a folder"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(tr("Cancel")) { dismiss() } }
            }
            .task {
                if !base.isEmpty && base != "auto" {
                    subs = (try? await api.subfolders(base)) ?? []
                } else {
                    subs = []
                }
                if let list = try? await api.folders() {
                    others = list.map(\.path).filter { $0 != base }
                }
            }
        }
    }

    private func folderRow(_ path: String) -> some View {
        let parts = path.split(separator: "/").map(String.init)
        let name = parts.last ?? path
        let wherePath = parts.dropLast().joined(separator: "/")
        return Button {
            onPick(FolderRefRules.folderLabel(path))
            dismiss()
        } label: {
            HStack(spacing: 10) {
                Image(systemName: "folder").foregroundStyle(Palette.inkMuted)
                VStack(alignment: .leading, spacing: 2) {
                    Text(name).foregroundStyle(Palette.ink)
                    if !wherePath.isEmpty {
                        Text(wherePath).font(.caption).foregroundStyle(Palette.inkFaint).lineLimit(1)
                    }
                }
            }
        }
    }
}

/// Pure rules for `[image #n]` references in the composer (matches web/imagerefs.ts).
enum ImageRefRules {
    static func label(_ n: Int) -> String { "[image #\(n)]" }

    static func insertRef(_ text: String, _ n: Int) -> String {
        let lead = (!text.isEmpty && text.last?.isWhitespace == false) ? " " : ""
        return text + lead + label(n) + " "
    }

    static func dropRef(_ text: String, _ n: Int) -> String {
        var out = text.replacingOccurrences(of: "\\[image[ \u{00A0}]#\(n)\\] ?", with: "", options: .regularExpression)
        guard let re = try? NSRegularExpression(pattern: "\\[image[ \u{00A0}]#(\\d+)\\]") else { return out }
        let ns = out as NSString
        let matches = re.matches(in: out, range: NSRange(location: 0, length: ns.length)).reversed()
        for m in matches {
            let numStr = ns.substring(with: m.range(at: 1))
            if let k = Int(numStr), k > n {
                out = (out as NSString).replacingCharacters(in: m.range, with: label(k - 1))
            }
        }
        return out
    }

    static func hasRefs(_ text: String) -> Bool {
        text.range(of: "\\[image[ \u{00A0}]#\\d+\\]", options: .regularExpression) != nil
    }
}

/// Compact model pill inside the chat reply box (web/ModelPicker.tsx `ModelTrigger`).
struct ModelTrigger: View {
    let task: TaskItem
    let onTap: () -> Void

    private var isAuto: Bool { task.route != nil }
    private var logoKey: String {
        let p = (task.provider ?? "claude").lowercased()
        if p.hasPrefix("codex") || p.hasPrefix("openai") { return "openai" }
        if p.hasPrefix("gemini") || p.hasPrefix("google") { return "google" }
        if p.hasPrefix("xai") || p.hasPrefix("grok") { return "xai" }
        if p.hasPrefix("openrouter") { return "openrouter" }
        return "anthropic"
    }

    private var label: String {
        if let text = task.modelText, !text.isEmpty { return text }
        if isAuto { return tr("Automatic") }
        if let p = task.provider, !p.isEmpty { return p }
        return tr("Model")
    }

    var body: some View {
        Button(action: onTap) {
            HStack(spacing: 5) {
                if isAuto {
                    Image(systemName: "arrow.triangle.2.circlepath")
                        .font(.caption.weight(.medium))
                        .foregroundStyle(Palette.inkMuted)
                } else {
                    ProviderLogo(key: logoKey, size: 13)
                }
                Text(label)
                    .font(.caption.weight(.medium))
                    .foregroundStyle(Palette.inkMuted)
                    .lineLimit(1)
                Image(systemName: "chevron.up.chevron.down")
                    .font(.caption2)
                    .foregroundStyle(Palette.inkFaint)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .background(Palette.surface, in: Capsule())
            .overlay(Capsule().strokeBorder(Palette.line, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(tr("Model") + ": " + label)
    }
}

/// Groups Chat details, Phone terminal, and `@` folder picker sheets into one modifier so `TaskChat.body` stays quick to type-check.
struct ChatPanelSheets: ViewModifier {
    let store: Store
    let taskId: String
    let task: TaskItem?
    let own: Bool
    @Binding var showDetails: Bool
    @Binding var terminal: TerminalRequest?
    @Binding var showFolderRef: Bool
    let onPickFolder: (String) -> Void

    func body(content: Content) -> some View {
        content
            .sheet(isPresented: $showDetails) {
                if let api = store.api, let t = task {
                    let place = store.places.first { $0.id == (t.place ?? "mac") }?.name ?? t.place ?? tr("Default")
                    ChatDetails(api: api, chat: t, own: own, developer: store.developer, place: place)
                }
            }
            .sheet(item: $terminal) { request in
                if let api = store.api { PhoneTerminal(api: api, taskId: taskId, request: request) }
            }
            .sheet(isPresented: $showFolderRef) {
                if let api = store.api {
                    FolderRefPicker(api: api, base: task?.cwd ?? "", onPick: onPickFolder)
                }
            }
    }
}

/// Target for editing or deleting a scheduled job from the Scheduled list.
struct ScheduledEditTarget: Identifiable { let id = UUID(); let taskId: String; let jobId: String; let cron: String }
struct ScheduledDeleteTarget: Identifiable { let id = UUID(); let taskId: String; let jobId: String }

/// Groups Scheduled edit sheet and delete dialog into one modifier so `TaskListView.body` stays quick to type-check.
struct ScheduledSheets: ViewModifier {
    let store: Store
    @Binding var editSchedule: ScheduledEditTarget?
    @Binding var deleteSchedule: ScheduledDeleteTarget?

    func body(content: Content) -> some View {
        content
            .sheet(item: $editSchedule) { item in
                RepeatPickerSheet(initial: RepeatSchedule.fromCron(item.cron), edit: true) { picked in
                    if let cron = picked.toCron(), cron != item.cron {
                        Task { await store.run(item.taskId, "schedule-time", body: ["jobId": item.jobId, "cron": cron, "tz": TimeZone.current.identifier]) }
                    }
                }
            }
            .confirmationDialog(
                tr("Delete schedule?"),
                isPresented: Binding(get: { deleteSchedule != nil }, set: { if !$0 { deleteSchedule = nil } }),
                titleVisibility: .visible,
                presenting: deleteSchedule
            ) { item in
                Button(tr("Delete"), role: .destructive) {
                    Task { await store.run(item.taskId, "unschedule", body: ["jobId": item.jobId]) }
                }
            } message: { _ in
                Text(tr("The chat stays; it no longer runs on this schedule."))
            }
    }
}
