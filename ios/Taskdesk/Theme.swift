import SwiftUI

/// Light, dark or the system's look (Settings › App › Appearance; this device).
enum AppTheme: String, CaseIterable, Identifiable {
    case system
    case light
    case dark

    static let key = "taskdesk.appTheme"

    var id: String { rawValue }

    var colorScheme: ColorScheme? {
        switch self {
        case .system: return nil
        case .light: return .light
        case .dark: return .dark
        }
    }
}

/// The look of the Mac app (web/styles.css): warm neutrals, black primary, green only for live, red only for errors.
enum Palette {
    static let bg = Color(hex: 0xFAFAFA, dark: 0x0C0C0E)
    static let surface = Color(hex: 0xFFFFFF, dark: 0x09090B)
    static let surfaceHover = Color(hex: 0xF4F4F5, dark: 0x18181B)
    static let surfaceStrong = Color(hex: 0xE4E4E7, dark: 0x27272A)
    static let line = Color(hex: 0xE4E4E7, dark: 0x27272A)
    static let ink = Color(hex: 0x09090B, dark: 0xFAFAFA)
    static let onInk = Color(hex: 0xFAFAFA, dark: 0x18181B)
    static let inkMuted = Color(hex: 0x52525B, dark: 0xA1A1AA)
    /// Small text too: at least 4.4:1 on every surface in both modes.
    static let inkFaint = Color(hex: 0x71717A, dark: 0x8B8B94)
    static let bubble = Color(hex: 0xF4F4F5, dark: 0x27272A)
    static let live = Color(hex: 0x15803D, dark: 0x4ADE80)
    static let danger = Color(hex: 0xB42318, dark: 0xF07A6E)
    static let dangerSoft = Color(hex: 0xFDECEA, dark: 0x2D1A17)
    static let info = Color(hex: 0x4A5F7A, dark: 0x9FB2CC)
    /// The person's turn in a task row's status line (web: the sidebar's blue).
    static let turn = Color(hex: 0x2F7CF6, dark: 0x6EA8FF)
    /// A passkey wait and the BOT tag (the desktop sidebar's violet).
    static let violet = Color(hex: 0x8B5CF6, dark: 0xA78BFA)
    static let infoSoft = Color(hex: 0xEDF0F4, dark: 0x1F2630)
    /// Priority tasks only (the ⚡ in the list, the heads-up banner): amber, readable as small text in both modes.
    static let priority = Color(hex: 0xB45309, dark: 0xFBBF24)
    static let prioritySoft = Color(hex: 0xFEF3C7, dark: 0x2E2412)
    /// Something needs a look but is not broken (Notice warn, Dot warn, Progress warn): the web's warn.
    static let warn = Color(hex: 0xB45309, dark: 0xF59E0B)
    /// Swipe actions: iOS always draws their label white, so these stay dark in both modes (ink is near white in dark).
    static let swipe = Color(hex: 0x09090B, dark: 0x52525B)
    static let swipeQuiet = Color(hex: 0x52525B, dark: 0x3F3F46)

    /// Settings › AI cost: each provider keeps one colour on its share bar and the day chart (web/css/ai-cost.css
    /// `--pv-*`, the same set, validated for colour vision deficiencies in light and dark). Never a status colour.
    static func provider(_ kind: String) -> Color {
        switch kind {
        case "claude": return Color(hex: 0xF47230, dark: 0xE76624)
        case "codex": return Color(hex: 0x257DE0, dark: 0x338CED)
        case "antigravity": return Color(hex: 0x00B894, dark: 0x00A888)
        case "openrouter": return Color(hex: 0x6A4CE2, dark: 0x9887EF)
        case "anthropic": return Color(hex: 0xF2A600, dark: 0xD28E05)
        case "ollama": return Color(hex: 0xEE7FAC, dark: 0xE24D8B)
        case "lmstudio": return Color(hex: 0x008A17, dark: 0x0AAC23)
        default: return inkFaint
        }
    }
}

extension Color {
    init(hex light: UInt32, dark: UInt32) {
        self.init(uiColor: UIColor { $0.userInterfaceStyle == .dark ? UIColor(hex: dark) : UIColor(hex: light) })
    }
}

extension UIColor {
    convenience init(hex: UInt32) {
        self.init(red: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255, blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
    }
}

extension View {
    /// The raised card of the Mac app: white, 12 pt corners, soft shadow.
    /// The shadow is the shape's own, not the whole card's: on the card it was drawn from everything inside (each line
    /// of text), in an extra pass on every frame while a list or the chat scrolled. The card is opaque, so it looks the same.
    func raisedCard(radius: CGFloat = 12) -> some View {
        background {
            RoundedRectangle(cornerRadius: radius, style: .continuous)
                .fill(Palette.surface)
                .shadow(color: .black.opacity(0.06), radius: 6, y: 2)
        }
        .overlay(RoundedRectangle(cornerRadius: radius, style: .continuous).strokeBorder(Palette.line.opacity(0.7), lineWidth: 0.5))
    }
}

/// Small round icon in a card head ("Needs you", "Done").
struct CardHead: View {
    let icon: String
    let title: String
    let strong: Bool

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: icon).font(.system(size: 10, weight: .bold))
                .frame(width: 22, height: 22)
                .background(strong ? Palette.ink : Palette.surfaceStrong, in: Circle())
                .foregroundStyle(strong ? Palette.onInk : Palette.inkMuted)
            Text(title).font(.footnote.weight(.semibold)).foregroundStyle(strong ? Palette.ink : Palette.inkMuted)
            if fold != nil {
                Spacer(minLength: 4)
                DockFoldButton()
            }
        }
    }

    @Environment(\.dockFold) private var fold
}

extension EnvironmentValues {
    /// Set inside the open dock: the card heads show ↓ at the right, which folds the dock to one line.
    @Entry var dockFold: (() -> Void)? = nil
}

/// ↓ at the top right of a card in the open dock: folds it to one line (the folded line has ↑ to open it again).
struct DockFoldButton: View {
    @Environment(\.dockFold) private var fold

    var body: some View {
        if let fold {
            Button(action: fold) {
                Image(systemName: "chevron.down").font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Palette.inkMuted)
                    .frame(width: 30, height: 26)
                    .background(Palette.surfaceStrong, in: Capsule())
                    .contentShape(Rectangle().inset(by: -8))
            }
            .buttonStyle(.plain)
            .accessibilityLabel(tr("Fold the card away"))
        }
    }
}

/// Several options or next steps at once (as on the Mac): a box next to each option, then "Send N together".
enum Picks {
    /// One answer for several picked options: each option's reply as a list (the same text as combineReplies in web/Chat.tsx).
    static func combine(_ replies: [String]) -> String {
        replies.count == 1 ? replies[0] : "I pick several of the options:\n" + replies.map { "- \($0)" }.joined(separator: "\n")
    }

    static func toggle(_ i: Int, in picked: inout [Int]) {
        if let at = picked.firstIndex(of: i) { picked.remove(at: at) } else { picked = (picked + [i]).sorted() }
    }

    /// Simulator screenshots: `-demoPick "0,2"` ticks these boxes on the open cards (debug builds only).
    static var demo: [Int] {
        #if DEBUG
        return (UserDefaults.standard.string(forKey: "demoPick") ?? "").split(separator: ",").compactMap { Int($0) }
        #else
        return []
        #endif
    }

    /// Simulator check: `-demoSendPicks 1` sends the ticked picks 4 s after an open card appears, once per launch (the
    /// task that opens next must not get them too; debug builds only).
    static func demoSend(_ send: @escaping () -> Void) {
        #if DEBUG
        guard UserDefaults.standard.bool(forKey: "demoSendPicks"), !demoSent else { return }
        demoSent = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 4, execute: send)
        #endif
    }

    #if DEBUG
    private static var demoSent = false
    #endif
}

/// The primary button in content (instead of `.borderedProminent`, whose label is always white: white on white in dark
/// mode, where the tint `Palette.ink` is near white). design-lint's `prominent-raw` keeps `.borderedProminent` out.
/// Never use it inside `.toolbar`: iOS 26 wraps every toolbar item in Liquid Glass chrome, so a filled button style
/// draws a button inside a pill (`toolbar-button` in design-lint).
/// `large`: full-width actions next to a `.bordered` `.controlSize(.large)` button (the same capsule and height).
struct InkButtonStyle: ButtonStyle {
    var small = false
    var large = false
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        let shape = large ? AnyShape(Capsule()) : AnyShape(RoundedRectangle(cornerRadius: small ? 8 : 10, style: .continuous))
        return configuration.label
            .font(large ? Font.body.weight(.semibold) : (small ? Font.caption : .subheadline).weight(.semibold))
            .padding(.horizontal, small ? 10 : large ? 20 : 14).frame(minHeight: small ? 28 : large ? 50 : 36)
            .foregroundStyle(Palette.onInk).tint(Palette.onInk)
            .background(Palette.ink, in: shape)
            .opacity(!enabled ? 0.45 : configuration.isPressed ? 0.75 : 1)
            // iPad with a pointer: the button lights up under it, as the system's own buttons do (nothing on a phone).
            .contentShape(.hoverEffect, shape)
            .hoverEffect(.highlight)
    }
}

/// Every switch: the live green when on. The app's tint is `Palette.ink`, near white in dark mode, where the
/// switch's white knob would vanish into an ink track (set once on the root, TaskdeskApp.swift).
struct LiveSwitchStyle: ToggleStyle {
    func makeBody(configuration: Configuration) -> some View {
        Toggle(configuration).toggleStyle(.switch).tint(Palette.live)
    }
}

/// The widest a chat runs (iPad, the chat full width): longer lines get hard to read. Narrower screens use their width.
enum Readable {
    static let width: CGFloat = 820
}

/// The app's motion for what follows a tap or a finger: a short spring without overshoot.
enum Motion {
    static let tap = Animation.spring(duration: 0.25, bounce: 0)
}

/// The name before the feel pack. Branches made before it still write `PressStyle()`; this keeps them building.
typealias PressStyle = PressableStyle

/// The pressed look of every tappable card, card button, dock chip and tile: a touch smaller and a little dimmer
/// while the finger is down, springing back on release. Reduce Motion: only the dim, no size change.
struct PressableStyle: ButtonStyle {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func makeBody(configuration: Configuration) -> some View {
        let down = configuration.isPressed
        configuration.label
            .opacity(down ? 0.75 : 1)
            .scaleEffect(down && !reduceMotion ? 0.97 : 1)
            .animation(reduceMotion ? nil : Motion.tap, value: down)
            // iPad with a pointer: a soft highlight under it.
            .hoverEffect(.highlight)
    }
}

/// Link chips like the Mac app.
/// A card's links. A tap follows Settings › App › Links › Open links in (the root's openURL, InAppBrowser.swift).
struct LinkChips: View {
    let links: [LinkItem]
    var body: some View {
        if !links.isEmpty {
            FlowLayout(spacing: 6) {
                ForEach(links, id: \.self) { l in
                    if let u = URL(string: l.url) {
                        Link(destination: u) {
                            HStack(spacing: 5) {
                                Image(systemName: "link").font(.caption2).foregroundStyle(Palette.inkMuted)
                                Text(l.label).font(.footnote).lineLimit(1)
                            }
                            .padding(.horizontal, 10).frame(height: 28)
                            .background(Palette.surfaceHover, in: Capsule())
                            .overlay(Capsule().strokeBorder(Palette.line, lineWidth: 1))
                            .foregroundStyle(Palette.ink)
                        }
                        .contextMenu { LinkMenu(url: u) } // the other way than Settings › App › Links › Open links in, or Copy
                    }
                }
            }
        }
    }
}

/// Wraps its children onto new lines.
struct FlowLayout: Layout {
    var spacing: CGFloat = 6

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache _: inout ()) -> CGSize {
        let rows = arrange(width: proposal.width ?? .infinity, subviews: subviews)
        return CGSize(width: proposal.width ?? rows.map(\.width).max() ?? 0, height: rows.reduce(0) { $0 + $1.height } + spacing * CGFloat(max(rows.count - 1, 0)))
    }

    func placeSubviews(in bounds: CGRect, proposal _: ProposedViewSize, subviews: Subviews, cache _: inout ()) {
        var y = bounds.minY
        for row in arrange(width: bounds.width, subviews: subviews) {
            var x = bounds.minX
            for i in row.items {
                let s = size(subviews[i], width: bounds.width)
                subviews[i].place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(s))
                x += s.width + spacing
            }
            y += row.height + spacing
        }
    }

    /// A child's natural size, but never wider than the line: a long one gets the line's width (and wraps or truncates
    /// inside) instead of running out of the card.
    private func size(_ v: LayoutSubview, width: CGFloat) -> CGSize {
        let s = v.sizeThatFits(.unspecified)
        guard width.isFinite, s.width > width else { return s }
        return v.sizeThatFits(ProposedViewSize(width: width, height: nil))
    }

    private struct Row { var items: [Int] = []; var width: CGFloat = 0; var height: CGFloat = 0 }

    private func arrange(width: CGFloat, subviews: Subviews) -> [Row] {
        var rows = [Row()]
        for i in subviews.indices {
            let s = size(subviews[i], width: width)
            if !rows[rows.count - 1].items.isEmpty && rows[rows.count - 1].width + spacing + s.width > width { rows.append(Row()) }
            var r = rows[rows.count - 1]
            r.width += (r.items.isEmpty ? 0 : spacing) + s.width
            r.height = max(r.height, s.height)
            r.items.append(i)
            rows[rows.count - 1] = r
        }
        return rows
    }
}

extension Color {
    /// A person's color from people.json ("#3b82f6"); nil when it is missing or not a hex color.
    init?(personHex: String?) {
        guard let s = personHex, s.hasPrefix("#"), s.count == 7, let v = UInt32(s.dropFirst(), radix: 16) else { return nil }
        self.init(uiColor: UIColor(hex: v))
    }
}

/// Whose task it is, on a shared server: the person's profile picture (else the initial in their color), then the name.
struct OwnerBadge: View {
    let person: PersonItem
    var showName = true

    var body: some View {
        HStack(spacing: 4) {
            PersonAvatar(person: person, size: 16)
            if showName { Text(person.name).font(.caption.weight(.medium)).foregroundStyle(Palette.inkMuted).lineLimit(1) }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(tr("{name}'s chat", ["name": person.name]))
    }
}

/// A person's round badge: their profile picture (server/avatars.ts, loaded with the app's own connection and kept for the
/// app's run), else their initial in their color. A picture that does not load leaves the initial.
struct PersonAvatar: View {
    @EnvironmentObject var store: Store
    let person: PersonItem
    var size: CGFloat = 16
    @State private var picture: UIImage?

    var body: some View {
        ZStack {
            if let picture {
                Image(uiImage: picture).resizable().scaledToFill()
            } else {
                Text(person.initial).font(.system(size: size * 0.62, weight: .bold)).foregroundStyle(.white)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(Color(personHex: person.color) ?? Palette.inkMuted)
            }
        }
        .frame(width: size, height: size)
        .clipShape(Circle())
        .task(id: person.avatar) {
            guard let path = person.avatar, let api = store.api else { picture = nil; return }
            picture = await MediaCache.avatar(path, api: api)
        }
    }
}

/// No connection to the server: what shows is the last copy, and nothing can be sent or changed until it is back.
struct OfflineNote: View {
    /// The time of the copy shown (Store.staleSince), when known.
    var since: Date? = nil
    var body: some View {
        Label(since.map { tr("Offline · view only. Showing the list from {time}; sending works again when {host} is reachable.", ["time": listTime($0), "host": Host.name]) }
              ?? tr("Offline · view only. Showing the last copy; sending works again when {host} is reachable.", ["host": Host.name]), systemImage: "wifi.slash")
            .font(.footnote).foregroundStyle(Palette.inkMuted)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 12).padding(.vertical, 8)
            .background(Palette.surfaceStrong, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}

/// Transition banner: this phone reaches the server over Tailscale, which the next release drops; says to join the
/// Taskdesk network (ServerInfo.tailscaleNotice). In a box like OfflineNote, at the top of the task list and of
/// Settings › Environments. Remove with the Tailscale code (TAS-298).
struct TailscaleNote: View {
    var text: String
    var body: some View {
        Label(text, systemImage: "exclamationmark.triangle")
            .font(.footnote).foregroundStyle(Palette.inkMuted)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 12).padding(.vertical, 8)
            .background(Palette.surfaceStrong, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}

/// When an old list is from: the time today ("01:24"), else the day and time ("Tue 01:24").
func listTime(_ d: Date, now: Date = Date()) -> String {
    let f = DateFormatter()
    f.locale = Locale(identifier: L10n.shared.lang == .de ? "de_DE" : "en_GB")
    f.setLocalizedDateFormatFromTemplate(Calendar.current.isDate(d, inSameDayAs: now) ? "HH:mm" : "EEE HH:mm")
    return f.string(from: d)
}

/// The list on screen is old and no new one is in yet (the app just opened, the network is slow): says from when it
/// is, in a box like OfflineNote, so the old copy never looks current.
struct StaleNote: View {
    var since: Date
    var body: some View {
        Label(tr("Connecting to {host}… Showing the list from {time}.", ["host": Host.name, "time": listTime(since)]), systemImage: "arrow.triangle.2.circlepath")
            .font(.footnote).foregroundStyle(Palette.inkMuted)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 12).padding(.vertical, 8)
            .background(Palette.surfaceStrong, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}

// MARK: - Shared parts

/// The shared parts of the web (web/ui/parts.tsx) with the same names, variants and sizes: Notice, Chip, Dot and
/// Progress. web/ui/parts.cases.json is the spec; PartsTests checks these against it, and scripts/tokens.mjs checks
/// that each palette colour is its web token's value (design/tokens.json, `mobile`).
enum PartColor {
    /// A web token's colour on the phone (the names parts.cases.json uses).
    static func of(_ token: String) -> Color? {
        switch token {
        case "ink": Palette.ink
        case "ink-muted": Palette.inkMuted
        case "ink-faint": Palette.inkFaint
        case "surface": Palette.surface
        case "surface-strong": Palette.surfaceStrong
        case "line": Palette.line
        case "live": Palette.live
        case "danger": Palette.danger
        case "danger-soft": Palette.dangerSoft
        case "info": Palette.info
        case "warn": Palette.warn
        case "prio": Palette.priority
        case "action": Palette.ink
        default: nil
        }
    }
}

/// Dot: a status dot. `ok` live or done, `wait` an empty ring (not yet), `bad`, `info`, `warn`, `prio`, `muted`, `accent`.
enum DotTone: String, CaseIterable {
    case ok, wait, bad, info, warn, prio, muted, accent
    var token: String {
        switch self {
        case .ok: "live"
        case .wait, .muted: "ink-faint"
        case .bad: "danger"
        case .info: "info"
        case .warn: "warn"
        case .prio: "prio"
        case .accent: "action"
        }
    }
    var ring: Bool { self == .wait }
}

enum PartSize: String, CaseIterable { case sm, md }

struct Dot: View {
    var tone: DotTone = .muted
    var size: PartSize = .md
    var label: String? = nil
    /// A user-picked colour (a group's, a label's, a person's): wins over the tone.
    var color: Color? = nil

    static func side(_ size: PartSize) -> CGFloat { size == .sm ? 6 : 8 }

    var body: some View {
        let c = color ?? PartColor.of(tone.token) ?? Palette.inkFaint
        Group {
            if tone.ring { Circle().strokeBorder(c, lineWidth: 1.5) } else { Circle().fill(c) }
        }
        .frame(width: Dot.side(size), height: Dot.side(size))
        .accessibilityHidden(label == nil)
        .accessibilityLabel(label ?? "")
    }
}

/// Progress: a track with a fill, 0–100.
enum ProgressTone: String, CaseIterable {
    case neutral, muted, accent, ok, info, warn, bad
    var token: String {
        switch self {
        case .neutral: "ink"
        case .muted: "ink-muted"
        case .accent: "action"
        case .ok: "live"
        case .info: "info"
        case .warn: "warn"
        case .bad: "danger"
        }
    }
}

enum ProgressSize: String, CaseIterable {
    case xs, sm, md
    var height: CGFloat { switch self { case .xs: 3; case .sm: 4; case .md: 6 } }
}

struct PartProgress: View {
    var value: Double?
    var tone: ProgressTone = .neutral
    var size: ProgressSize = .md
    var label: String? = nil

    static let track = "surface-strong"

    /// The value clamped to 0–100; nil or not a number is empty (parts.cases.json `progress.clamp`).
    static func clamp(_ v: Double?) -> Double {
        guard let v, v.isFinite else { return 0 }
        return min(100, max(0, v))
    }

    var body: some View {
        let v = PartProgress.clamp(value)
        GeometryReader { g in
            ZStack(alignment: .leading) {
                Capsule().fill(PartColor.of(PartProgress.track) ?? Palette.surfaceStrong)
                Capsule().fill(PartColor.of(tone.token) ?? Palette.ink).frame(width: g.size.width * v / 100)
            }
        }
        .frame(height: size.height)
        .accessibilityElement()
        .accessibilityLabel(label ?? "")
        .accessibilityValue("\(Int(v.rounded())) %")
        .accessibilityHidden(label == nil)
    }
}

/// Chip: a round toggle or small action in a row of choices; `on` marks it picked. The phones' chips are taller than
/// the web's (32, sm 28: a finger, not a pointer); the look is the same (Parts.swift `chipLook`, `ChipText`).
struct Chip<Label: View>: View {
    var on = false
    var size: PartSize = .md
    let action: () -> Void
    @ViewBuilder var label: () -> Label

    static func height(_ size: PartSize) -> CGFloat { size == .sm ? 28 : 32 }
    static var onColors: (fill: String, text: String) { ("ink", "surface") }
    static var offColors: (fill: String, text: String, border: String) { ("surface", "ink-muted", "line") }

    var body: some View {
        Button(action: action) {
            label().chipLook(on: on, size: size)
        }
        .buttonStyle(PressableStyle())
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// Notice: a message about the state of things, a box with a soft fill per tone.
enum NoticeTone: String, CaseIterable {
    case neutral, info, warn, danger
    var text: String { switch self { case .neutral: "ink"; case .info: "ink-muted"; case .warn: "warn"; case .danger: "danger" } }
    var fill: String { switch self { case .neutral: "surface-strong"; case .info: "info"; case .warn: "warn"; case .danger: "danger-soft" } }
    /// The share of `fill` over the background; nil = the colour as it is.
    var fillPercent: Int? { switch self { case .info: 8; case .warn: 12; default: nil } }
    /// Screen readers: danger is an alert, everything else a status (parts.cases.json `notice.role`).
    var role: String { self == .danger ? "alert" : "status" }
}

struct Notice<Content: View>: View {
    var tone: NoticeTone = .neutral
    @ViewBuilder var content: () -> Content

    var body: some View {
        let fill = PartColor.of(tone.fill) ?? Palette.surfaceStrong
        content()
            .font(.footnote)
            .foregroundStyle(PartColor.of(tone.text) ?? Palette.ink)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 12).padding(.vertical, 9)
            .background(tone.fillPercent.map { fill.opacity(Double($0) / 100) } ?? fill, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .overlay {
                if tone == .info { RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(fill.opacity(0.25), lineWidth: 1) }
            }
            .accessibilityElement(children: .combine)
    }
}

