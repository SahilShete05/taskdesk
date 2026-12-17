import SwiftUI

/// The agent's steps in the chat, as on the web (web/ToolSteps.tsx): a run of tool calls as one group line ("Read 3
/// files, ran 2 commands"), each step as icon + label (the server sets them, web/toolitem.ts), opened: its arguments as
/// key/value lines, its command in a shell block, then its output. A group of one step shows that step. While the agent
/// works on the group's last step, the line shows that step's label with a live dot.
/// The group line's rule is web/toolgroup.ts; ToolStepsTests runs shared/feed/toolgroup.cases.json.
enum ToolSteps {
    /// Which kind the line names first when two have as many steps.
    static let order = ["edit", "create", "command", "read", "search", "websearch", "open", "click", "type", "screenshot", "browser", "computer", "agent", "message", "skill", "plan", "think", "src", "tool", "you", "mac", "orchestrator"]
    /// One and many of each kind.
    static let words: [String: (String, String)] = [
        "edit": ("Edited a file", "Edited {n} files"),
        "create": ("Created a file", "Created {n} files"),
        "command": ("Ran a command", "Ran {n} commands"),
        "read": ("Read a file", "Read {n} files"),
        "search": ("Searched", "Searched {n} times"),
        "websearch": ("Searched the web", "Searched the web {n} times"),
        "open": ("Opened a page", "Opened {n} pages"),
        "click": ("Clicked once", "Clicked {n} times"),
        "type": ("Typed once", "Typed {n} times"),
        "screenshot": ("Took a screenshot", "Took {n} screenshots"),
        "browser": ("Used the browser", "Used the browser {n} times"),
        "computer": ("Used the computer", "Used the computer {n} times"),
        "agent": ("Started a subagent", "Started {n} subagents"),
        "message": ("Messaged a subagent", "Sent {n} messages to subagents"),
        "skill": ("Used a skill", "Used {n} skills"),
        "plan": ("Updated the plan", "Updated the plan {n} times"),
        "think": ("Thought", "Thought {n} times"),
        "tool": ("Used a tool", "Used {n} tools"),
        "you": ("You ran a command", "You ran {n} commands"),
        "mac": ("Ran a command on the computer", "Ran {n} commands on the computer"),
        "orchestrator": ("The orchestrator stepped in", "The orchestrator stepped in {n} times"),
    ]

    /// A row of a step group: a tool call, a command the person ran from a card, an orchestrator note.
    static func isStep(_ e: ChatEvent) -> Bool { e.kind == "tool" || e.kind == "command" || e.kind == "orchestrator" }

    /// A thinking step the chat must not draw yet (shared/items/thinking.ts liveThought). The working line already
    /// says "Thinking"; the row appears when the thought ends ("Thought for {time}", or "Thought" with no time).
    static func isLiveThought(_ e: ChatEvent) -> Bool {
        guard e.kind == "tool" else { return false }
        let reasoning: ChatItem.ReasoningItem? = {
            if case .reasoning(let r) = e.item { return r }
            return nil
        }()
        let think = reasoning != nil || e.act == "think" || e.name == "Thinking"
        guard think else { return false }
        switch reasoning?.status {
        case .running, .pending: return true
        case .completed, .failed, .interrupted, .cancelled: return false
        case .unknown, nil: break
        }
        if e.running == true { return true }
        return e.result == nil && e.running != false
    }

    /// What the group line reads of a step.
    struct Step: Equatable {
        var act: String?
        var labelKey: String?
        var source: String?
        var ran: String?
    }

    static func step(_ e: ChatEvent) -> Step {
        if e.kind == "command" { return Step(ran: e.where == "mac" ? "mac" : "you") }
        if e.kind == "orchestrator" { return Step(act: "orchestrator") }
        return Step(act: e.act, labelKey: e.labelKey, source: e.source?.name)
    }

    /// The kind a step counts as on the group line (web/toolgroup.ts groupKind).
    static func kind(_ s: Step) -> String {
        if let ran = s.ran { return ran }
        let key = s.labelKey ?? ""
        switch s.act {
        case "edit": return key.hasPrefix("Created") ? "create" : "edit"
        case "web": return key.hasPrefix("Searched") ? "websearch" : "open"
        case "browser", "computer":
            if key.hasPrefix("Clicked") { return "click" }
            if key.hasPrefix("Typed") { return "type" }
            if key.hasPrefix("Took a screenshot") { return "screenshot" }
            if s.act == "browser", key.hasPrefix("Opened") { return "open" }
            return s.act!
        case "agent": return key.hasPrefix("Messaged") ? "message" : "agent"
        case "command", "read", "search", "skill", "plan", "think", "orchestrator": return s.act!
        default:
            if let name = s.source, !name.isEmpty { return "src:" + name }
            return "tool"
        }
    }

    private static func rank(_ k: String) -> Int { order.firstIndex(of: k.hasPrefix("src:") ? "src" : k) ?? order.count }

    /// The two kinds with the most steps (ties by `order`) as (key, vars), and how many steps the rest has.
    static func phrases(_ steps: [Step]) -> (parts: [(String, [String: Any])], more: Int) {
        var counts: [String: Int] = [:]
        var seen: [String] = []
        for s in steps {
            let k = kind(s)
            if counts[k] == nil { seen.append(k) }
            counts[k, default: 0] += 1
        }
        // Thinking never leads the line while the run did other work too (web/toolgroup.ts).
        let kinds = seen.sorted { a, b in (a == "think") != (b == "think") ? b == "think" : counts[a]! != counts[b]! ? counts[a]! > counts[b]! : rank(a) < rank(b) }
        let parts: [(String, [String: Any])] = kinds.prefix(2).map { k in
            if k.hasPrefix("src:") { return ("Used {name}", ["name": String(k.dropFirst(4))]) }
            let n = counts[k]!
            let w = words[k]!
            return n == 1 ? (w.0, [:]) : (w.1, ["n": n])
        }
        let more = kinds.dropFirst(2).reduce(0) { $0 + counts[$1]! }
        return (parts, more)
    }

    /// The group line in `lang`. English lower-cases each phrase after the first; German keeps its nouns.
    static func text(_ steps: [Step], lang: Lang, translate t: (String, [String: Any]) -> String) -> String {
        let (parts, more) = phrases(steps)
        let words = parts.enumerated().map { i, p -> String in
            let s = t(p.0, p.1)
            return i > 0 && lang == .en ? s.prefix(1).lowercased() + s.dropFirst() : s
        }
        let list = words.joined(separator: ", ")
        return more > 0 ? t("{list} and {n} more", ["list": list, "n": more]) : list
    }

    /// A step's label in the app's language (web/toolgroup.ts stepLabel): its key with the vars and `{sub}`, else the
    /// English label, else the summary or the tool's name.
    static func label(_ e: ChatEvent, translate t: (String, [String: Any]) -> String = { tr($0, $1) }) -> String {
        if let key = e.labelKey {
            var vars: [String: Any] = e.labelVars ?? [:]
            if let sub = e.labelSub { vars["sub"] = t(sub.key, sub.vars ?? [:]) }
            return t(key, vars)
        }
        // An older server: a command by its label, an orchestrator note by its action.
        if e.kind == "orchestrator" { return t(orchestratorKey(e.action), [:]) }
        if e.kind == "command" { return e.label ?? e.command ?? "" }
        return [e.label, e.summary, e.name].compactMap { $0 }.first { !$0.isEmpty } ?? ""
    }

    /// A compaction's sizes in the app's language ("154k → 23k tokens", web/stepnote.ts), when the server sent them.
    static func sizeText(_ e: ChatEvent, translate t: (String, [String: Any]) -> String = { tr($0, $1) }) -> String? {
        e.sizeKey.map { t($0, e.sizeVars ?? [:]) }
    }

    /// An orchestrator note's key by its action (web/stepnote.ts ORCH_KEYS), for an event an older server sent.
    static func orchestratorKey(_ action: String?) -> String {
        switch action {
        case "continue": return "Orchestrator: went on"
        case "answer": return "Orchestrator answered for you"
        default: return "Orchestrator: needs you"
        }
    }

    /// The SF Symbol of each icon name the server gives.
    static func symbol(_ icon: String?) -> String {
        switch icon {
        case "terminal": return "terminal"
        case "file": return "doc.text"
        case "pencil": return "pencil"
        case "search": return "magnifyingglass"
        case "globe": return "globe"
        case "cursor": return "cursorarrow.rays"
        case "monitor": return "desktopcomputer"
        case "robot": return "person.crop.circle.badge.checkmark"
        case "sparkle": return "sparkles"
        case "list": return "list.bullet"
        case "plug": return "powerplug"
        default: return "wrench.and.screwdriver"
        }
    }

    /// The text of one line of an opened step: a sub-step's label in the app's language, else its value.
    static func rowText(_ r: ChatEvent.ArgRow, translate t: (String, [String: Any]) -> String = { tr($0, $1) }) -> String {
        guard let l = r.label else { return r.v }
        var vars: [String: Any] = l.vars ?? [:]
        if let sub = l.sub { vars["sub"] = t(sub.key, sub.vars ?? [:]) }
        return t(l.key, vars)
    }

    /// One line as plain text (shared/items/toolargs.cases.json): two spaces per depth, the key, two spaces, the text.
    static func rowLine(_ r: ChatEvent.ArgRow, translate t: (String, [String: Any]) -> String) -> String {
        let text = rowText(r, translate: t)
        return String(repeating: "  ", count: r.d ?? 0) + r.k + (text.isEmpty ? "" : "  " + text)
    }

    static func failed(_ e: ChatEvent) -> Bool { e.kind == "command" ? (e.exitCode ?? 0) != 0 : e.kind == "orchestrator" ? false : e.isError == true || e.sub?.status == "failed" }
    static func running(_ e: ChatEvent) -> Bool { e.kind == "command" ? e.exitCode == nil : e.kind == "orchestrator" ? false : e.running == true }

    static func exitCode(_ e: ChatEvent) -> Int? {
        if case .command(let c) = e.item, let code = c.exitCode { return code }
        return e.exitCode
    }

    enum InlineDiff: Equatable {
        case lines([(added: Bool, text: String)])
        case tooLarge
        static func == (lhs: InlineDiff, rhs: InlineDiff) -> Bool {
            switch (lhs, rhs) {
            case (.tooLarge, .tooLarge): return true
            case let (.lines(a), .lines(b)):
                return a.count == b.count && zip(a, b).allSatisfy { $0.added == $1.added && $0.text == $1.text }
            default: return false
            }
        }
    }

    static func inlineDiff(_ e: ChatEvent) -> InlineDiff? {
        guard case .fileChange(let fc) = e.item else { return nil }
        let oldText = fc.oldText ?? ""
        let newText = fc.newText ?? ""
        guard !oldText.isEmpty || !newText.isEmpty else { return nil }
        if oldText.count + newText.count > 2048 { return .tooLarge }
        let oldLines = oldText.isEmpty ? [] : oldText.components(separatedBy: "\n")
        let newLines = newText.isEmpty ? [] : newText.components(separatedBy: "\n")
        if oldLines.count + newLines.count > 40 { return .tooLarge }
        var out: [(added: Bool, text: String)] = []
        for l in oldLines { out.append((false, l)) }
        for l in newLines { out.append((true, l)) }
        return .lines(out)
    }
}

/// A subagent's progress after its step's label; its time goes on each second while it runs.
private struct SubMeta: View {
    let sub: StepSub
    @ObservedObject private var l10n = L10n.shared
    var body: some View {
        if sub.status == "running" {
            TimelineView(.periodic(from: .now, by: 1)) { ctx in line(ctx.date) }
        } else {
            line(Date())
        }
    }
    @ViewBuilder private func line(_ date: Date) -> some View {
        let text = StepSub.meta(sub, now: date.timeIntervalSince1970 * 1000) { tr($0, $1) }
        if !text.isEmpty { Text(text).font(.caption.monospacedDigit()).foregroundStyle(Palette.inkFaint).lineLimit(1).fixedSize() }
    }
}

/// Lines added and removed by an edit (or a group of steps), shown in developer view only.
private struct DiffStat: View {
    let added: Int
    let removed: Int
    var body: some View {
        if added > 0 || removed > 0 {
            HStack(spacing: 4) {
                if added > 0 { Text("+\(added)").foregroundStyle(Palette.live) }
                if removed > 0 { Text("−\(removed)").foregroundStyle(Palette.danger) }
            }
            .font(.caption.monospacedDigit())
            .fixedSize()
        }
    }
}

/// One step: closed, its icon and label; tap to see its arguments, command and output.
struct ToolStepRow: View {
    let event: ChatEvent
    var live = false
    var developer = false
    var taskId: String? = nil
    @State private var open = false
    @State private var copiedInput = false

    var body: some View {
        let failed = ToolSteps.failed(event)
        let running = live && ToolSteps.running(event)
        VStack(alignment: .leading, spacing: 4) {
            Button { if opens { withAnimation(.snappy) { open.toggle() } } } label: {
                HStack(spacing: 6) {
                    Image(systemName: event.kind == "command" ? "terminal" : event.kind == "orchestrator" ? "arrow.triangle.branch" : ToolSteps.symbol(event.icon))
                        .font(.system(size: 11, weight: .medium)).frame(width: 15)
                        .foregroundStyle(failed ? Palette.danger : Palette.inkFaint)
                    Text(ToolSteps.label(event)).font(.body).lineLimit(1)
                    if running { Dot(tone: .ok, size: .sm) }
                    if developer { DiffStat(added: event.added ?? 0, removed: event.removed ?? 0) }
                    if let sub = event.sub { SubMeta(sub: sub) }
                    if failed { Dot(tone: .bad, size: .sm) }
                }
                .foregroundStyle(Palette.inkMuted)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if open { detail.padding(.leading, 21) }
        }
    }

    /// An orchestrator note without a reason or text has nothing to open.
    private var opens: Bool {
        event.kind != "orchestrator" || !(event.reason ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !(event.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    @ViewBuilder private var detail: some View {
        if event.kind == "orchestrator" {
            // Why the orchestrator acted, and what it wrote to the agent.
            VStack(alignment: .leading, spacing: 6) {
                if let r = event.reason, !r.isEmpty { Text(r).font(.body).foregroundStyle(Palette.inkMuted).textSelection(.enabled) }
                if let t = event.text, !t.isEmpty { Markdown(text: t).font(.body) }
            }
            .padding(.horizontal, 12).padding(.vertical, 8).frame(maxWidth: .infinity, alignment: .leading)
            .background(Palette.surfaceHover, in: RoundedRectangle(cornerRadius: 8))
        } else if event.act == "think" {
            // The agent's thinking: its text as written, no arguments (web/toolitem.ts THINKING_TOOL).
            Text(event.result.flatMap { $0.isEmpty ? nil : $0 } ?? tr("(no output)"))
                .font(.callout).foregroundStyle(Palette.inkMuted).textSelection(.enabled)
                .padding(.leading, 8)
                .overlay(alignment: .leading) { Rectangle().fill(Palette.line).frame(width: 2) }
        } else {
            stepDetail
        }
    }

    @ViewBuilder private var stepDetail: some View {
        VStack(alignment: .leading, spacing: 6) {
            if event.kind == "tool" {
                HStack(spacing: 8) {
                    if let name = event.name, !name.isEmpty {
                        Text(name).font(.caption.monospaced()).foregroundStyle(Palette.inkFaint).lineLimit(1)
                    }
                    Spacer(minLength: 4)
                    Button(action: copyInput) {
                        Image(systemName: copiedInput ? "checkmark" : "doc.on.doc")
                            .font(.caption.weight(.medium))
                            .foregroundStyle(copiedInput ? Palette.live : Palette.inkFaint)
                            .frame(width: 26, height: 26)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(copiedInput ? tr("Copied") : tr("Copy the input as JSON"))
                    .help(tr("Copy the input as JSON"))
                }
            }
            ForEach(Array((event.kv ?? []).enumerated()), id: \.offset) { _, row in
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    Text(row.k).font(.caption).foregroundStyle(Palette.inkFaint)
                    Text(ToolSteps.rowText(row)).font(.caption).foregroundStyle(Palette.inkMuted).lineLimit(6).textSelection(.enabled)
                }
                .padding(.leading, CGFloat(row.d ?? 0) * 12)
            }
            if let cmd = event.kind == "command" ? event.command : event.cmd, !cmd.isEmpty {
                Text("$ " + cmd).font(.caption.monospaced()).textSelection(.enabled)
                    .padding(8).frame(maxWidth: .infinity, alignment: .leading)
                    .background(Palette.surfaceHover, in: RoundedRectangle(cornerRadius: 6))
            }
            if let summary = event.sub?.summary, !summary.isEmpty {
                VStack(alignment: .leading, spacing: 2) {
                    Text(tr("Subagent result")).font(.caption).foregroundStyle(Palette.inkFaint)
                    Text(summary).font(.caption).foregroundStyle(Palette.inkMuted).textSelection(.enabled)
                }
            }
            let output = event.kind == "command" ? event.output : event.result
            if live && ToolSteps.running(event) && (output ?? "").isEmpty && (event.sub?.summary ?? "").isEmpty {
                ShimmerText(tr("Running…"), font: .caption)
            } else {
                Text(output.flatMap { $0.isEmpty ? nil : $0 } ?? tr("(no output)"))
                    .font(.caption.monospaced()).lineLimit(30).textSelection(.enabled)
                    .padding(8).frame(maxWidth: .infinity, alignment: .leading)
                    .background(Palette.surfaceStrong, in: RoundedRectangle(cornerRadius: 6))
            }
        }
    }

    private func copyInput() {
        Haptics.light()
        if let args = event.args, !args.isEmpty {
            UIPasteboard.general.string = args
            flashCopied()
            return
        }
        let fallback = ToolInputJson.fallback(event)
        if let taskId, let api = Store.live?.api {
            let eid = event.id
            Task {
                let json = (try? await api.toolInput(taskId, eventId: eid)) ?? fallback
                UIPasteboard.general.string = json
                flashCopied()
            }
        } else {
            UIPasteboard.general.string = fallback
            flashCopied()
        }
    }

    private func flashCopied() {
        copiedInput = true
        Task {
            try? await Task.sleep(for: .seconds(1.2))
            copiedInput = false
        }
    }
}

/// Tool calls in a row as one quiet line; tap to see each step. One step shows as that step.
struct ToolGroup: View {
    let tools: [ChatEvent]
    var live = false
    var developer = false
    var taskId: String? = nil
    @State private var open = false
    @ObservedObject private var l10n = L10n.shared

    var body: some View {
        if tools.count == 1, let only = tools.first {
            ToolStepRow(event: only, live: live, developer: developer, taskId: taskId)
        } else {
            let added = tools.reduce(0) { $0 + ($1.added ?? 0) }
            let removed = tools.reduce(0) { $0 + ($1.removed ?? 0) }
            VStack(alignment: .leading, spacing: 4) {
                Button { withAnimation(.snappy) { open.toggle() } } label: {
                    HStack(spacing: 6) {
                        Image(systemName: "chevron.right").font(.system(size: 9, weight: .bold)).rotationEffect(.degrees(open ? 90 : 0))
                        Text(title).font(.callout).lineLimit(1)
                        if working { Dot(tone: .ok, size: .sm) }
                        if developer { DiffStat(added: added, removed: removed) }
                        if tools.contains(where: ToolSteps.failed) { Dot(tone: .bad, size: .sm) }
                    }
                    .foregroundStyle(working ? Palette.inkMuted : Palette.inkFaint)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(title)
                if open {
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(Array(tools.enumerated()), id: \.element.id) { i, t in
                            ToolStepRow(event: t, live: live && i == tools.count - 1, developer: developer, taskId: taskId)
                        }
                    }
                    .padding(.leading, 15)
                }
            }
        }
    }

    private var working: Bool { live && tools.last.map(ToolSteps.running) == true }

    private var title: String {
        if working, let last = tools.last { return ToolSteps.label(last) }
        return ToolSteps.text(tools.map(ToolSteps.step), lang: l10n.lang) { tr($0, $1) }
    }
}
