import SwiftUI

/// Taskdesk's own lines in the chat (web/noteitem.ts, the web's NoteRow): a status line, an error, and the message
/// Taskdesk sent the agent in the person's place ("↻ Continue where you stopped", first line only). The server sets
/// `labelKey` + `labelVars` (+ `labelSubs`), `icon` and `tone`; the app only translates and draws. A text without a key
/// (an engine's own words) shows as it came. All three apps run shared/items/noteitem.cases.json.
enum Notes {
    /// The line in the app's language (web noteText): the key with its vars, each sub translated first.
    static func text(_ e: ChatEvent, translate t: (String, [String: Any]) -> String = { tr($0, $1) }) -> String {
        guard let key = e.labelKey else { return e.text ?? "" }
        return part(ChatEvent.NotePart(key: key, vars: e.labelVars, subs: e.labelSubs), t)
    }

    static func part(_ p: ChatEvent.NotePart, _ t: (String, [String: Any]) -> String) -> String {
        var vars: [String: Any] = p.vars ?? [:]
        for (k, sub) in p.subs ?? [:] { vars[k] = part(sub, t) }
        return t(p.key, vars)
    }

    /// The tone of a row: the server's, else by its kind (an older server).
    static func tone(_ e: ChatEvent) -> String {
        if let t = e.tone { return t }
        return e.kind == "error" ? "danger" : "info"
    }

    /// The SF Symbol of each icon name the server gives a note.
    static func symbol(_ icon: String?, kind: String) -> String {
        switch icon ?? (kind == "error" ? "danger" : kind == "user" ? "retry" : "info") {
        case "retry": return "arrow.clockwise"
        case "warn", "danger": return "exclamationmark.triangle"
        case "computer": return "laptopcomputer"
        case "folder": return "folder"
        case "rewind": return "arrow.uturn.backward"
        case "lock": return "lock"
        case "clock": return "clock"
        case "fork": return "arrow.triangle.branch"
        case "plug": return "powerplug"
        default: return "info.circle"
        }
    }
    /// The label of a notice's action button.
    static func actionLabel(_ key: ChatItem.ActionKey) -> String? {
        switch key {
        case .retry: return tr("Send again")
        case .switchAccount: return tr("Switch account")
        case .signIn: return tr("Sign in")
        case .move: return tr("Move task")
        case .prioritize: return tr("Prioritize")
        case .unknown: return nil
        }
    }

    private static let urlCut = try! NSRegularExpression(pattern: #"(?: (?:for|to|from|at|on|in|fetching|loading|reaching|calling|opening|getting|posting))?\s+https?://\S.*$"#, options: [.caseInsensitive])
    private static let hasUrl = try! NSRegularExpression(pattern: #"https?://"#, options: [.caseInsensitive])
    private static let jsonCut = try! NSRegularExpression(pattern: #"\s+[\{\[].*$"#)
    private static let dashCut = try! NSRegularExpression(pattern: #"\s+[—–]\s+.*$"#)
    private static let parenCut = try! NSRegularExpression(pattern: #"\s+\([^)]{20,}.*$"#)
    private static let colonCut = try! NSRegularExpression(pattern: #":\s+.{25,}$"#)
    private static let trailPunct = try! NSRegularExpression(pattern: #"[:;,—–-]+\s*$"#)

    /// Short one-line summary for a freeform error row when folded; expanding reveals the full error text.
    /// Matches shared/items/originsummary.ts errorSummary and runs errorCases in originsummary.cases.json.
    static func errorSummary(_ text: String) -> String {
        guard let first = text.components(separatedBy: "\n")
            .map({ $0.trimmingCharacters(in: .whitespacesAndNewlines) })
            .first(where: { !$0.isEmpty }) else { return "" }
        var s = first
        func apply(_ re: NSRegularExpression) {
            let stripped = re.stringByReplacingMatches(in: s, range: NSRange(s.startIndex..., in: s), withTemplate: "")
            let next = trailPunct.stringByReplacingMatches(in: stripped, range: NSRange(stripped.startIndex..., in: stripped), withTemplate: "")
                .trimmingCharacters(in: .whitespacesAndNewlines)
            if next.count >= 4 { s = next }
        }
        if hasUrl.firstMatch(in: s, range: NSRange(s.startIndex..., in: s)) != nil { apply(urlCut) }
        if s.count > 60 {
            apply(jsonCut)
            apply(dashCut)
            apply(parenCut)
            apply(colonCut)
        }
        return s
    }
}

/// One note at body size like a step line: muted, a warning in its color, an error in red.
/// Always strictly one line when folded; if shortened (e.g. a verbose error) or clipped by the viewport,
/// a chevron lets the person expand the full text.
struct NoteRow: View {
    let event: ChatEvent
    var canAct = false
    var onAction: ((ChatItem.Action) -> Void)? = nil
    @State private var acted = false
    @State private var open = false
    @State private var renderedWidth: CGFloat = 0
    @State private var naturalWidth: CGFloat = 0

    private var noticeAction: ChatItem.Action? {
        if case .notice(let n) = event.item { return n.action }
        return nil
    }

    private var overflows: Bool { naturalWidth > renderedWidth + 1 && renderedWidth > 0 }

    var body: some View {
        let tone = Notes.tone(event)
        let raw = Notes.text(event)
        let fullText = event.kind == "user" ? (raw.components(separatedBy: "\n").first ?? raw) : raw
        let foldedText: String = {
            if event.kind == "error" && event.labelKey == nil {
                let s = Notes.errorSummary(fullText)
                return s.isEmpty ? fullText : s
            }
            return fullText.components(separatedBy: "\n").first ?? fullText
        }()
        let hasDetail = foldedText != fullText
        let expandable = hasDetail || overflows || open
        let lineText = (open && !hasDetail) ? fullText : foldedText
        let ink = tone == "danger" ? Palette.danger : tone == "warn" ? Palette.inkMuted : Palette.inkFaint
        let iconColor = tone == "danger" ? Palette.danger : tone == "warn" ? Palette.warn : Palette.inkFaint

        let mainLine = HStack(alignment: .firstTextBaseline, spacing: 6) {
            Image(systemName: Notes.symbol(event.icon, kind: event.kind)).font(.footnote)
                .foregroundStyle(iconColor)
            Text(lineText)
                .font(.body)
                .foregroundStyle(ink)
                .lineLimit(open && !hasDetail ? nil : 1)
                .truncationMode(.tail)
                .multilineTextAlignment(.leading)
                .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { w in
                    if !open { renderedWidth = w }
                }
                .background(
                    Text(foldedText)
                        .font(.body)
                        .lineLimit(1)
                        .fixedSize(horizontal: true, vertical: false)
                        .hidden()
                        .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { naturalWidth = $0 }
                )
            if expandable {
                Image(systemName: "chevron.right")
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(ink)
                    .rotationEffect(.degrees(open ? 90 : 0))
            }
            Spacer(minLength: 0)
        }
        .contentShape(Rectangle())

        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                if expandable {
                    Button { withAnimation(.snappy) { open.toggle() } } label: { mainLine }
                        .buttonStyle(.plain)
                        .frame(maxWidth: .infinity, alignment: .leading)
                } else {
                    mainLine
                        .textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                if canAct, !acted, let action = noticeAction, let label = Notes.actionLabel(action.key), let onAction {
                    Button(label) {
                        acted = true
                        onAction(action)
                    }
                    .font(.caption.weight(.medium))
                    .buttonStyle(.bordered)
                    .controlSize(.small)
                }
            }
            if open && hasDetail {
                Text(fullText)
                    .font(.footnote)
                    .foregroundStyle(tone == "danger" ? Palette.danger : Palette.inkMuted)
                    .textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 10).padding(.vertical, 8)
                    .background(tone == "danger" ? Palette.dangerSoft : Palette.surface, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).stroke(Palette.line, lineWidth: 1))
                    .padding(.leading, 20)
            }
        }
        .accessibilityElement(children: .contain)
    }
}

/// Helper to extract sender task title from legacy agent-note prefix.
enum OriginHelpers {
    private static let agentPrefix = try! NSRegularExpression(pattern: #"^\[A note from the agent of the task "([^"]+)"[^\]]*\]\n?"#)

    static func senderTitle(in text: String, fallback: String) -> String {
        let ns = text as NSString
        if let m = agentPrefix.firstMatch(in: text, range: NSRange(location: 0, length: ns.length)), m.range(at: 1).location != NSNotFound {
            let s = ns.substring(with: m.range(at: 1))
            if !s.isEmpty { return s }
        }
        return fallback
    }

    static func stripAgentPrefix(_ text: String) -> String {
        let ns = text as NSString
        if let m = agentPrefix.firstMatch(in: text, range: NSRange(location: 0, length: ns.length)) {
            let rest = ns.substring(from: m.range.upperBound).trimmingCharacters(in: .whitespacesAndNewlines)
            if !rest.isEmpty { return rest }
        }
        return text
    }
}

/// Automation-sent message: folded bubble with "Automation" + job name, first line as summary, tap opens full text, "Open schedule" link.
struct AutomationRow: View {
    let event: ChatEvent
    var jobName: String? = nil
    var onOpenSchedule: (() -> Void)? = nil
    @State private var open = false

    private var firstLine: String { Self.summary(event.text ?? "") }

    /// The one-line summary (shared/items/originsummary.ts, the same cases): the first line that is not blank; a
    /// prompt that opens with Taskdesk's bracketed header ("[Taskdesk Inbox: a round of 10 conversations…] Work…")
    /// shows the header's words without the brackets; a standalone preamble line skips to the next non-blank line.
    static func summary(_ text: String) -> String {
        let lines = text.components(separatedBy: "\n")
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
        guard let first = lines.first else { return "" }
        let ns = first as NSString
        guard let re = try? NSRegularExpression(pattern: #"^\[Taskdesk(?: [^:\]\n]{1,40})?:\s*([^\]\n]*)\]"#),
              let m = re.firstMatch(in: first, range: NSRange(location: 0, length: ns.length)) else { return first }
        if m.range.length == ns.length && lines.count > 1 { return lines[1] }
        guard let r = Range(m.range(at: 1), in: first) else { return first }
        let rawInner = first[r].trimmingCharacters(in: .whitespacesAndNewlines)
        let inner: String = if let dot = rawInner.range(of: ". "), dot.lowerBound > rawInner.startIndex {
            String(rawInner[..<rawInner.index(after: dot.lowerBound)])
        } else {
            rawInner
        }
        guard let c = inner.first else { return first }
        return c.uppercased() + inner.dropFirst()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Text(tr("Automation")).font(.caption.weight(.semibold)).foregroundStyle(Palette.ink)
                if let jobName, !jobName.isEmpty {
                    Text(jobName).font(.caption).foregroundStyle(Palette.inkMuted).lineLimit(1)
                }
                Spacer(minLength: 4)
                if let onOpenSchedule {
                    Button(tr("Open schedule"), action: onOpenSchedule)
                        .font(.caption.weight(.medium))
                        .buttonStyle(.plain)
                        .foregroundStyle(Palette.info)
                }
            }
            Button { withAnimation(.snappy) { open.toggle() } } label: {
                HStack(spacing: 6) {
                    Text(firstLine).font(.body).foregroundStyle(Palette.inkMuted).lineLimit(1)
                    Spacer(minLength: 4)
                    Image(systemName: "chevron.right")
                        .font(.system(size: 10, weight: .semibold))
                        .foregroundStyle(Palette.inkFaint)
                        .rotationEffect(.degrees(open ? 90 : 0))
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if open {
                Divider()
                Markdown(text: event.text ?? "").font(.body)
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 8)
        .background(Palette.surface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Palette.line, lineWidth: 1))
    }
}

/// Agent-sent message: one folded line "Received a message from <task title>"; tap opens full text.
struct AgentSentRow: View {
    let event: ChatEvent
    let taskTitle: String
    @State private var open = false

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Button { withAnimation(.snappy) { open.toggle() } } label: {
                HStack(spacing: 6) {
                    Image(systemName: "person.crop.circle.badge.checkmark").font(.footnote).foregroundStyle(Palette.inkFaint)
                    Text(tr("Received a message from {title}", ["title": taskTitle])).font(.body).foregroundStyle(Palette.inkFaint).lineLimit(open ? nil : 1).multilineTextAlignment(.leading)
                    Image(systemName: "chevron.right")
                        .font(.system(size: 10, weight: .semibold))
                        .foregroundStyle(Palette.inkFaint)
                        .rotationEffect(.degrees(open ? 90 : 0))
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if open {
                Markdown(text: OriginHelpers.stripAgentPrefix(event.text ?? "")).font(.body)
                    .padding(.leading, 20)
            }
        }
    }
}
