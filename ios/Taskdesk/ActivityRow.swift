import SwiftUI

/// What happened to a task, as one quiet line in the chat (server/activity.ts: a split, a merge, a switch, a reminder,
/// …). The server sets `labelKey` + `labelVars` (+ `labelSubs`), `whoKey` + `whoVars` and `icon` (web/activityitem.ts);
/// the app only translates and draws. A text without a key shows as it came. All three apps run
/// shared/items/activityitem.cases.json.
enum Activities {
    /// The line in the app's language: the key with its vars (each sub translated first), else the text as it came.
    static func text(_ e: ChatEvent, translate t: (String, [String: Any]) -> String = { tr($0, $1) }) -> String {
        guard let key = e.labelKey else { return e.text ?? "" }
        return Notes.part(ChatEvent.NotePart(key: key, vars: e.labelVars, subs: e.labelSubs), t)
    }

    /// "by Alice" in the app's language.
    static func who(_ e: ChatEvent, translate t: (String, [String: Any]) -> String = { tr($0, $1) }) -> String? {
        guard let key = e.whoKey else { return e.who }
        return t(key, e.whoVars ?? [:])
    }

    /// The icon of each act (web/activityitem.ts ACT_ICONS), for an older server that sends no `icon`.
    static let actIcons: [String: String] = [
        "page": "globe", "widget": "visual", "split": "split", "kept": "kept", "merge": "merge", "closed": "closed", "account": "account",
        "provider": "model", "place": "server", "schedule": "repeat", "unschedule": "repeat", "remind": "bell", "reminded": "bell",
        "unremind": "bellOff", "archive": "archive", "unarchive": "unarchive", "reply": "message", "stop": "stop", "resume": "play",
        "rename": "pencil", "access": "lock", "report": "bug", "clipboard": "copy", "priority": "priority", "import": "import", "overlap": "merge",
    ]

    /// The icon's name: the server's, else by the act.
    static func icon(_ e: ChatEvent) -> String { e.icon ?? actIcons[e.act ?? ""] ?? "clock" }

    /// The SF Symbol of each icon name (web/activityitem.ts ActIcon).
    static func symbol(_ icon: String) -> String {
        switch icon {
        case "globe": return "globe"
        case "visual": return "chart.bar.doc.horizontal"
        case "split": return "arrow.triangle.branch"
        case "kept": return "minus.circle"
        case "merge": return "arrow.triangle.merge"
        case "closed": return "xmark.square"
        case "account": return "person.crop.circle"
        case "model": return "cpu"
        case "server": return "server.rack"
        case "repeat": return "repeat"
        case "bell": return "bell"
        case "bellOff": return "bell.slash"
        case "archive": return "archivebox"
        case "unarchive": return "tray.and.arrow.up"
        case "message": return "bubble.left"
        case "stop": return "stop.fill"
        case "play": return "play"
        case "pencil": return "pencil"
        case "lock": return "lock"
        case "bug": return "ladybug"
        case "copy": return "doc.on.clipboard"
        case "priority": return "bolt.fill"
        case "import": return "square.and.arrow.down"
        default: return "clock"
        }
    }
}

/// One activity line: icon, text, the task it points to (a tap opens it), who did it and when.
/// Strictly one line when folded; if clipped by the viewport, a chevron expands the full text.
struct ActivityRow: View {
    let event: ChatEvent
    @State private var open = false
    @State private var renderedWidth: CGFloat = 0
    @State private var naturalWidth: CGFloat = 0

    private var overflows: Bool { naturalWidth > renderedWidth + 1 && renderedWidth > 0 }
    private var expandable: Bool { overflows || open }

    private var time: String {
        Calendar.current.isDateInToday(event.date) ? event.date.formatted(Date.FormatStyle(date: .omitted, time: .shortened).locale(L10n.shared.locale)) : event.date.formatted(.dateTime.day().month(.abbreviated).hour().minute().locale(L10n.shared.locale))
    }

    private var line: AttributedString {
        var s = AttributedString(Activities.text(event))
        if let ref = event.ref {
            var link = AttributedString(" " + ref.title)
            link.underlineStyle = .single
            link.foregroundColor = Palette.inkMuted
            s += link
        }
        if let who = Activities.who(event) { s += AttributedString(" " + who) }
        var t = AttributedString(" · " + time)
        t.foregroundColor = Palette.inkFaint.opacity(0.75)
        t.font = .caption
        s += t
        return s
    }

    var body: some View {
        let textView = Text(line)
            .font(.body)
            .foregroundStyle(Palette.inkFaint)
            .lineLimit(open ? nil : 1)
            .truncationMode(.tail)
            .multilineTextAlignment(.leading)
            .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { w in
                if !open { renderedWidth = w }
            }
            .background(
                Text(line)
                    .font(.body)
                    .lineLimit(1)
                    .fixedSize(horizontal: true, vertical: false)
                    .hidden()
                    .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { naturalWidth = $0 }
            )

        let chevron = Image(systemName: "chevron.right")
            .font(.system(size: 10, weight: .semibold))
            .foregroundStyle(Palette.inkFaint)
            .rotationEffect(.degrees(open ? 90 : 0))

        if let ref = event.ref {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Button { Push.shared.openTask = ref.id } label: {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Image(systemName: Activities.symbol(Activities.icon(event))).font(.footnote)
                            .foregroundStyle(Palette.inkFaint)
                        textView
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityHint(tr("Opens {title}", ["title": ref.title]))
                if expandable {
                    Button { withAnimation(.snappy) { open.toggle() } } label: {
                        chevron.padding(.horizontal, 2)
                    }
                    .buttonStyle(.plain)
                }
                Spacer(minLength: 0)
            }
        } else if expandable {
            Button { withAnimation(.snappy) { open.toggle() } } label: {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Image(systemName: Activities.symbol(Activities.icon(event))).font(.footnote)
                        .foregroundStyle(Palette.inkFaint)
                    textView
                    chevron
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        } else {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Image(systemName: Activities.symbol(Activities.icon(event))).font(.footnote)
                    .foregroundStyle(Palette.inkFaint)
                textView
                Spacer(minLength: 0)
            }
        }
    }
}
