import SwiftUI
import UIKit

// The small elements of the app, one set for every screen (docs/ui.md "Small elements"): StatusMark, Checkbox, Dot
// (Theme.swift) and DotLabel, Badge, Count, Chip (Theme.swift) and the chip look, the three icon sizes, icon buttons,
// capsule buttons and IconLabel, which centres an icon on the first line of its text. The web has the same parts in
// web/ui/parts.tsx, Android in ui/Parts.kt.

// MARK: - Icon sizes

/// The three icon sizes. Text-style based, so an icon scales with Dynamic Type like the text next to it: small
/// (inside small text, chips, badges), regular (rows, buttons, menus: pass the style of the text next to it),
/// large (status marks in big rows, toolbars). No fixed `.system(size:)` for an icon next to text.
enum IconSize {
    case small, regular, large
    var style: Font.TextStyle {
        switch self {
        case .small: .caption
        case .regular: .body
        case .large: .title3
        }
    }
    var font: Font { .system(style) }
}

extension View {
    /// An icon in one of the three sizes (`regular` takes the style of the text next to it when given).
    func iconSize(_ size: IconSize, _ style: Font.TextStyle? = nil, weight: Font.Weight = .regular) -> some View {
        font(.system(style ?? size.style).weight(weight))
    }
}

// MARK: - Icon and text alignment

extension Font.TextStyle {
    var uiStyle: UIFont.TextStyle {
        switch self {
        case .largeTitle: .largeTitle
        case .title: .title1
        case .title2: .title2
        case .title3: .title3
        case .headline: .headline
        case .subheadline: .subheadline
        case .callout: .callout
        case .footnote: .footnote
        case .caption: .caption1
        case .caption2: .caption2
        default: .body
        }
    }
}

extension DynamicTypeSize {
    var uiCategory: UIContentSizeCategory {
        switch self {
        case .xSmall: .extraSmall
        case .small: .small
        case .medium: .medium
        case .large: .large
        case .xLarge: .extraLarge
        case .xxLarge: .extraExtraLarge
        case .xxxLarge: .extraExtraExtraLarge
        case .accessibility1: .accessibilityMedium
        case .accessibility2: .accessibilityLarge
        case .accessibility3: .accessibilityExtraLarge
        case .accessibility4: .accessibilityExtraExtraLarge
        case .accessibility5: .accessibilityExtraExtraExtraLarge
        @unknown default: .large
        }
    }
}

/// Puts a view's centre on the cap-height middle of the first text line in `style`, inside an
/// `HStack(alignment: .firstTextBaseline)`: an icon, dot, mark or avatar sits centred on the first line at every
/// Dynamic Type size, also when the text wraps. Never a hand nudge (`.offset(y:)`, `.padding(.top, 2)`) instead.
struct FirstLineCentered: ViewModifier {
    let style: Font.TextStyle
    @Environment(\.dynamicTypeSize) private var type

    func body(content: Content) -> some View {
        let f = UIFont.preferredFont(forTextStyle: style.uiStyle, compatibleWith: UITraitCollection(preferredContentSizeCategory: type.uiCategory))
        let lift = f.capHeight / 2
        content.alignmentGuide(.firstTextBaseline) { d in d[VerticalAlignment.center] + lift }
    }
}

extension View {
    /// See FirstLineCentered.
    func firstLineCentered(_ style: Font.TextStyle = .body) -> some View { modifier(FirstLineCentered(style: style)) }
}

/// An icon (or dot, mark, avatar) next to text, centred on the text's first line, also when the text wraps.
/// `style` is the text style of the first line.
struct IconLabel<Icon: View, Title: View>: View {
    var style: Font.TextStyle = .body
    var spacing: CGFloat = 6
    let icon: Icon
    let title: Title

    init(style: Font.TextStyle = .body, spacing: CGFloat = 6, @ViewBuilder icon: () -> Icon, @ViewBuilder title: () -> Title) {
        self.style = style
        self.spacing = spacing
        self.icon = icon()
        self.title = title()
    }

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: spacing) {
            icon.firstLineCentered(style)
            title
        }
    }
}

// MARK: - Status mark

/// The state icon of a chat, task, to-do, bot or step in a list: one set of outline symbols in a circle (or the bare
/// symbol where no circle exists), one weight. Colours: asks you `info`, failed `danger`, approve `ink`, working the
/// green wave; everything else muted ink. Only the Checkbox fills.
enum StatusKind: String, CaseIterable {
    case ask, failed, approve, working, later, done, archived, paused, queued, review, todo, progress, backlog, canceled, workflow, limit, handover, idle

    var symbol: String {
        switch self {
        case .ask: "questionmark.circle"
        case .failed: "exclamationmark.circle"
        case .approve: "key"
        case .working: "circle"
        case .later: "clock"
        case .done: "checkmark.circle"
        case .archived: "archivebox.circle"
        case .paused: "pause.circle"
        case .queued: "hourglass.circle"
        case .review: "eye.circle"
        case .todo, .idle: "circle"
        case .progress: "circle.lefthalf.filled"
        case .backlog: "circle.dashed"
        case .canceled: "xmark.circle"
        case .workflow: "arrow.triangle.2.circlepath.circle"
        case .limit: "gauge.with.dots.needle.33percent"
        case .handover: "arrow.right.circle"
        }
    }

    var color: Color {
        switch self {
        case .ask, .review, .handover: Palette.info
        case .failed: Palette.danger
        case .approve: Palette.ink
        case .working: Palette.live
        case .done, .backlog, .canceled, .idle: Palette.inkFaint
        default: Palette.inkMuted
        }
    }
}

/// StatusMark's size per context: `row` in the lists (20 pt at the default text size, `.title3`), `inline` in a line
/// of body text, `small` next to footnote or caption text (steps, card heads).
enum StatusMarkSize {
    case row, inline, small
    var style: Font.TextStyle {
        switch self {
        case .row: .title3
        case .inline: .body
        case .small: .footnote
        }
    }
}

struct StatusMark: View {
    let kind: StatusKind
    var size: StatusMarkSize = .row
    /// Said by VoiceOver when the mark is the only place that names the state; nil: hidden (the row says it).
    var label: String? = nil
    @ScaledMetric(relativeTo: .title3) private var rowBox: CGFloat = 24
    @ScaledMetric(relativeTo: .body) private var inlineBox: CGFloat = 20
    @ScaledMetric(relativeTo: .footnote) private var smallBox: CGFloat = 16

    init(_ kind: StatusKind, size: StatusMarkSize = .row, label: String? = nil) {
        self.kind = kind
        self.size = size
        self.label = label
    }

    private var box: CGFloat {
        switch size {
        case .row: rowBox
        case .inline: inlineBox
        case .small: smallBox
        }
    }

    var body: some View {
        Group {
            if kind == .working {
                WorkWave()
            } else {
                Image(systemName: kind.symbol).font(.system(size.style).weight(.regular)).foregroundStyle(kind.color)
            }
        }
        .frame(width: box, height: box)
        .accessibilityHidden(label == nil)
        .accessibilityLabel(label ?? "")
    }
}

/// The control that ticks a to-do or a checklist item, or picks several options: an empty box, then a filled check.
/// The only filled mark. `onInk`: on an ink fill (the first, recommended option of a card).
struct Checkbox: View {
    let on: Bool
    var style: Font.TextStyle = .body
    var onInk = false

    var body: some View {
        Image(systemName: on ? "checkmark.square.fill" : "square")
            .font(.system(style).weight(.regular))
            .foregroundStyle(onInk ? Palette.onInk : on ? Palette.ink : Palette.inkFaint)
            .accessibilityHidden(true)
    }
}

// MARK: - Dot with a name

/// A dot and a name (a group, a label, a state): the dot 8 (or 6 with `small`), 6 apart, centred on the first line.
struct DotLabel: View {
    let text: String
    var tone: DotTone = .muted
    /// A user-picked colour (a group's or a label's); wins over `tone`.
    var color: Color? = nil
    var size: PartSize = .md
    var style: Font.TextStyle = .footnote

    var body: some View {
        IconLabel(style: style, spacing: 6) {
            Dot(tone: tone, size: size, color: color)
        } title: {
            Text(text)
        }
    }
}

extension Dot {
    /// The dot of a user-picked colour (a group's, a label's: "#3b82f6"); muted when it has none.
    init(hex: String?, size: PartSize = .md) {
        self.init(tone: .muted, size: size, color: Color(personHex: hex))
    }
}

// MARK: - Badge

/// Badge: a short state label (Connected, Limited, Queued, Paused …). 22 high (sm 18), xs corners, xs text (sm 2xs).
enum BadgeTone: String, CaseIterable {
    case neutral, outline, ok, bad, warn, now
}

struct Badge: View {
    let text: String
    var tone: BadgeTone = .neutral
    var size: PartSize = .md

    init(_ text: String, tone: BadgeTone = .neutral, size: PartSize = .md) {
        self.text = text
        self.tone = tone
        self.size = size
    }

    static func height(_ size: PartSize) -> CGFloat { size == .sm ? 18 : 22 }
    static let radius: CGFloat = 6

    private var colors: (fill: Color, text: Color, border: Color?) {
        switch tone {
        case .neutral: (Palette.surfaceStrong, Palette.inkMuted, nil)
        case .outline: (.clear, Palette.inkMuted, Palette.line)
        case .ok: (Palette.live.opacity(0.08), Palette.live, nil)
        case .bad: (Palette.dangerSoft, Palette.danger, nil)
        case .warn: (Palette.warn.opacity(0.14), Palette.warn, nil)
        case .now: (Palette.ink, Palette.onInk, nil)
        }
    }

    var body: some View {
        let c = colors
        let shape = RoundedRectangle(cornerRadius: Badge.radius, style: .continuous)
        Text(text)
            .font((size == .sm ? Font.caption2 : .caption).weight(.medium))
            .lineLimit(1).fixedSize() // never wraps letter by letter on a narrow row
            .padding(.horizontal, size == .sm ? 6 : 8)
            .frame(minHeight: Badge.height(size))
            .foregroundStyle(c.text)
            .background(c.fill, in: shape)
            .overlay { if let b = c.border { shape.strokeBorder(b, lineWidth: 1) } }
    }
}

// MARK: - Count

/// Native tab bars keep their system badges. Our counts grow with Dynamic Type and
/// use the same cap-height centre as FirstLineCentered, including on numbered steps.
struct Count: View {
    enum Size {
        case compact, regular, step
        var diameter: CGFloat {
            switch self {
            case .compact: 14
            case .regular: 16
            case .step: 20
            }
        }
    }

    let n: Int
    let strong: Bool
    let size: Size
    @Environment(\.dynamicTypeSize) private var type

    init(_ n: Int, strong: Bool = false, size: Size = .regular) {
        self.n = n
        self.strong = strong
        self.size = size
    }

    var body: some View {
        let traits = UITraitCollection(preferredContentSizeCategory: type.uiCategory)
        let points = UIFont.preferredFont(forTextStyle: .caption2, compatibleWith: traits).pointSize
        let font = UIFont.monospacedDigitSystemFont(ofSize: points, weight: .semibold)
        DigitLayout(size: size, capHeight: font.capHeight) {
            Text("\(n)").font(Font(font)).lineLimit(1).fixedSize()
        }
        .foregroundStyle(strong ? Palette.onInk : (size == .compact ? Palette.ink : Palette.inkMuted))
        .background(strong ? Palette.ink : (size == .compact ? Palette.onInk : Palette.surfaceStrong), in: Capsule())
    }

    private struct DigitLayout: Layout {
        let size: Size
        let capHeight: CGFloat

        func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
            let text = subviews[0].sizeThatFits(.unspecified)
            let height = max(size.diameter, text.height)
            return CGSize(width: max(height, text.width + (size == .compact ? 4 : 8)), height: height)
        }

        func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
            let baseline = subviews[0].dimensions(in: .unspecified)[VerticalAlignment.firstTextBaseline]
            subviews[0].place(at: CGPoint(x: bounds.midX, y: bounds.midY + capHeight / 2 - baseline),
                              anchor: .top, proposal: .unspecified)
        }
    }
}

// MARK: - Chips

extension View {
    /// The chip look (Theme.swift's Chip) for a chip that is not a plain Button: a Link, a Menu label, a ButtonStyle.
    func chipLook(on: Bool = false, size: PartSize = .md) -> some View {
        modifier(ChipLook(on: on, size: size))
    }
}

struct ChipLook: ViewModifier {
    var on: Bool
    var size: PartSize

    func body(content: Content) -> some View {
        let off = Chip<EmptyView>.offColors, onc = Chip<EmptyView>.onColors
        content
            .font((size == .sm ? Font.caption : .footnote).weight(.medium)).lineLimit(1)
            .padding(.horizontal, size == .sm ? 10 : 12).frame(minHeight: Chip<EmptyView>.height(size))
            .foregroundStyle(PartColor.of(on ? onc.text : off.text) ?? Palette.ink)
            .background(PartColor.of(on ? onc.fill : off.fill) ?? Palette.surface, in: Capsule())
            .overlay(Capsule().strokeBorder(PartColor.of(on ? onc.fill : off.border) ?? Palette.line, lineWidth: 1))
            .contentShape(Capsule())
            .contentShape(.hoverEffect, Capsule())
    }
}

/// What a chip shows before its text: a group's dot (6) or a small icon.
enum ChipLead {
    case dot(Color?)
    case tone(DotTone)
    case icon(String)
}

/// A chip's content: the lead (a 6 dot or a small icon), the text, and an optional count.
struct ChipText: View {
    let text: String
    var lead: ChipLead? = nil
    var count: Int? = nil
    var on = false

    var body: some View {
        HStack(spacing: 6) {
            switch lead {
            case .dot(let c): Dot(tone: .muted, size: .sm, color: c)
            case .tone(let t): Dot(tone: t, size: .sm, color: on && t == .accent ? Palette.onInk : nil)
            case .icon(let name): Image(systemName: name).iconSize(.small, weight: .semibold)
            case nil: EmptyView()
            }
            Text(text)
            if let count { Text("\(count)").monospacedDigit().opacity(0.7) }
        }
    }
}

extension Chip where Label == ChipText {
    /// A chip with text and an optional lead (a group's dot or a small icon) and count.
    init(_ text: String, on: Bool = false, lead: ChipLead? = nil, count: Int? = nil, size: PartSize = .md, action: @escaping () -> Void) {
        self.init(on: on, size: size, action: action) { ChipText(text: text, lead: lead, count: count, on: on) }
    }
}

/// A chip as a ButtonStyle (a chip inside a Menu, a context menu or a Link-like Button that builds its own label).
struct ChipButtonStyle: ButtonStyle {
    var on = false
    var size: PartSize = .md

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .chipLook(on: on, size: size)
            .opacity(configuration.isPressed ? 0.75 : 1)
            .hoverEffect(.highlight)
    }
}

// MARK: - Buttons

/// An icon-only button: a 44 pt touch target, the icon plain or (`filled`) in a 32 circle. Keep its
/// accessibilityLabel on the Button.
struct IconButtonStyle: ButtonStyle {
    var filled = false
    var tint: Color = Palette.inkMuted
    @ScaledMetric(relativeTo: .body) private var circle: CGFloat = 32

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.body.weight(.medium))
            .foregroundStyle(tint)
            .frame(width: circle, height: circle)
            .background(filled ? Palette.surfaceStrong : .clear, in: Circle())
            .frame(minWidth: 44, minHeight: 44)
            .contentShape(Rectangle())
            .opacity(configuration.isPressed ? 0.6 : 1)
            .contentShape(.hoverEffect, Circle())
            .hoverEffect(.highlight)
    }
}

/// A capsule button's label (the card and sheet actions): primary (ink) or outline, 36 high (32 `small`); `danger`
/// writes an outline one in the danger red (Remove, Stop).
struct CapsuleLabel: View {
    let text: String
    var primary = false
    var small = false
    var icon: String? = nil
    var danger = false

    init(_ text: String, primary: Bool = false, small: Bool = false, icon: String? = nil, danger: Bool = false) {
        self.text = text
        self.primary = primary
        self.small = small
        self.icon = icon
        self.danger = danger
    }

    static func height(small: Bool) -> CGFloat { small ? 32 : 36 }

    var body: some View {
        HStack(spacing: 6) {
            if let icon { Image(systemName: icon).iconSize(.small, weight: .semibold) }
            Text(text)
        }
        .font((small ? Font.footnote : .subheadline).weight(.semibold))
        .lineLimit(1)
        .padding(.horizontal, small ? 12 : 14).frame(minHeight: CapsuleLabel.height(small: small))
        .background(primary ? Palette.ink : Palette.surface, in: Capsule())
        .overlay(Capsule().strokeBorder(primary ? Color.clear : Palette.line, lineWidth: 1))
        .foregroundStyle(primary ? Palette.onInk : danger ? Palette.danger : Palette.ink)
        .contentShape(Capsule())
    }
}

/// Two or more actions side by side inside a row or a card (Delete · Send, Cancel · Remove, Open · Copy link · Stop):
/// each one its own capsule. The app's tint is ink, so a plain (`.borderless`) text button looks exactly like a label,
/// and two of them next to each other read as one line of text. Settings rows with more than one action use a Menu
/// instead (ProfilePictureRow); a single action in a Settings row stays the system's plain button.
struct CapsuleButton: View {
    let text: String
    var primary = false
    var small = true
    var icon: String? = nil
    var danger = false
    let action: () -> Void
    @Environment(\.isEnabled) private var enabled

    init(_ text: String, primary: Bool = false, small: Bool = true, icon: String? = nil, danger: Bool = false, action: @escaping () -> Void) {
        self.text = text
        self.primary = primary
        self.small = small
        self.icon = icon
        self.danger = danger
        self.action = action
    }

    var body: some View {
        Button(action: action) { CapsuleLabel(text, primary: primary, small: small, icon: icon, danger: danger).opacity(enabled ? 1 : 0.45) }
            .buttonStyle(PressableStyle())
    }
}

// MARK: - Result notes

/// A setting's result line (Saved, Signed out, an error): check in muted ink when it worked, the danger mark when it
/// failed. Green stays for live/connected and red for failed only, so a plain "done" is not green.
struct ResultLabel: View {
    let text: String
    let ok: Bool

    var body: some View {
        IconLabel(style: .subheadline) {
            Image(systemName: ok ? "checkmark.circle" : "exclamationmark.circle").font(.subheadline)
                .foregroundStyle(ok ? Palette.inkMuted : Palette.danger)
        } title: {
            Text(text).font(.subheadline).foregroundStyle(ok ? Palette.ink : Palette.danger)
        }
        .accessibilityElement(children: .combine)
    }
}
