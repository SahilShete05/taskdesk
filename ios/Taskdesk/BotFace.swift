import SwiftUI

/// Visual activity state for a Bot's round Taskdesk avatar (matches web/BotFace.tsx).
enum BotAvatarState: Equatable {
    case idle
    case working
    case question
    case passkey
    case error
    case limit
    case done
    case sleep

    static func from(mark: RowStatus.Mark) -> BotAvatarState {
        switch mark {
        case .working: return .working
        case .question: return .question
        case .passkey: return .passkey
        case .error: return .error
        case .limit: return .limit
        case .done: return .done
        case .workflow, .later: return .sleep
        case .archived, .idle: return .idle
        }
    }

    static func from(bot b: BotStats) -> BotAvatarState {
        if b.working { return .working }
        if b.stuck != nil { return .error }
        if b.needsYou { return .question }
        if b.nextWake != nil { return .sleep }
        return .idle
    }
}

/// A Bot's face format ("g:<glyph>:<color>", color optional; default onboarding mint "g:smile").
/// Matches web/BotFace.tsx: round circle with the 3/4 Taskdesk ring, expressive eyes/mouth,
/// and status icons in the 10-o'clock gap.
enum BotGlyph {
    static let defaultFace = "g:smile"

    static let all: [(name: String, symbol: String)] = [
        ("flask", "flask"), ("coffee", "cup.and.saucer"), ("bell", "bell"), ("calendar", "calendar"), ("checklist", "checklist"),
        ("timer", "timer"), ("note", "note.text"), ("heart", "heart"), ("bolt", "bolt"),
        ("star", "star"), ("smile", "face.smiling"), ("ghost", "eyes"), ("owl", "bird"), ("sun", "sun.max"),
        ("moon", "moon.stars"), ("cloud", "cloud"), ("home", "house"), ("gift", "gift"), ("ticket", "ticket"),
        ("book", "book"), ("cap", "graduationcap"), ("atom", "atom"), ("dna", "point.3.connected.trianglepath.dotted"),
        ("planet", "globe.europe.africa"), ("bulb", "lightbulb"), ("palette", "paintpalette"), ("brush", "paintbrush.pointed"),
        ("inbox", "tray"),
    ]

    /// Legacy color palette (kept for compatibility).
    static let colors: [(id: String, color: Color)] = [
        ("red", Color(red: 0.84, green: 0.35, blue: 0.33)), ("orange", Color(red: 0.85, green: 0.47, blue: 0.29)),
        ("yellow", Color(red: 0.90, green: 0.66, blue: 0.25)), ("green", Color(red: 0.40, green: 0.62, blue: 0.31)),
        ("teal", Color(red: 0.33, green: 0.60, blue: 0.54)), ("blue", Color(red: 0.36, green: 0.56, blue: 0.85)),
        ("purple", Color(red: 0.48, green: 0.40, blue: 0.80)), ("pink", Color(red: 0.76, green: 0.35, blue: 0.52)),
    ]

    /// Settings pastel palette matching web/css/bots-parts.css (default "" = onboarding mint).
    static let pastelChoices: [(id: String, light: Color, dark: Color, dot: Color)] = [
        ("", Color(red: 0.655, green: 0.953, blue: 0.816), Color(red: 0.525, green: 0.937, blue: 0.675), Color(red: 0.133, green: 0.773, blue: 0.369)), // design-lint: allow Bot avatar pastel palette
        ("teal", Color(red: 0.600, green: 0.965, blue: 0.894), Color(red: 0.369, green: 0.918, blue: 0.831), Color(red: 0.051, green: 0.580, blue: 0.533)), // design-lint: allow Bot avatar pastel palette
        ("blue", Color(red: 0.749, green: 0.859, blue: 0.996), Color(red: 0.576, green: 0.773, blue: 0.992), Color(red: 0.145, green: 0.388, blue: 0.922)), // design-lint: allow Bot avatar pastel palette
        ("purple", Color(red: 0.867, green: 0.839, blue: 0.996), Color(red: 0.769, green: 0.710, blue: 0.992), Color(red: 0.486, green: 0.227, blue: 0.929)), // design-lint: allow Bot avatar pastel palette
        ("pink", Color(red: 0.984, green: 0.812, blue: 0.910), Color(red: 0.976, green: 0.659, blue: 0.831), Color(red: 0.859, green: 0.153, blue: 0.467)), // design-lint: allow Bot avatar pastel palette
        ("red", Color(red: 0.996, green: 0.792, blue: 0.792), Color(red: 0.988, green: 0.647, blue: 0.647), Color(red: 0.863, green: 0.149, blue: 0.149)), // design-lint: allow Bot avatar pastel palette
        ("orange", Color(red: 0.996, green: 0.843, blue: 0.667), Color(red: 0.992, green: 0.729, blue: 0.455), Color(red: 0.918, green: 0.345, blue: 0.047)), // design-lint: allow Bot avatar pastel palette
        ("yellow", Color(red: 0.996, green: 0.941, blue: 0.541), Color(red: 0.992, green: 0.878, blue: 0.278), Color(red: 0.792, green: 0.541, blue: 0.016)), // design-lint: allow Bot avatar pastel palette
    ]

    static func parse(_ face: String) -> (glyph: String, color: String)? {
        let p = face.split(separator: ":", omittingEmptySubsequences: false).map(String.init)
        guard p.count >= 2, p[0] == "g", !p[1].isEmpty else { return nil }
        return (all.contains(where: { $0.name == p[1] }) ? p[1] : "star", p.count > 2 ? p[2] : "")
    }

    static func colorId(_ face: String) -> String {
        guard let c = parse(face)?.color else { return "" }
        if c == "green" { return "" }
        return pastelChoices.contains(where: { $0.id == c }) ? c : ""
    }

    static func fillColor(for face: String, dark: Bool) -> Color {
        let id = colorId(face)
        let match = pastelChoices.first(where: { $0.id == id }) ?? pastelChoices[0]
        return dark ? match.dark : match.light
    }

    static func dotColor(for face: String) -> Color {
        let id = colorId(face)
        return (pastelChoices.first(where: { $0.id == id }) ?? pastelChoices[0]).dot
    }

    static func make(_ glyph: String, _ color: String) -> String { color.isEmpty ? "g:\(glyph)" : "g:\(glyph):\(color)" }
    /// The face as text for titles: empty for a drawn glyph.
    static func text(_ face: String) -> String { parse(face) == nil ? face : "" }
    /// "face name" for a title (a glyph has no text form: just the name).
    static func title(_ face: String, _ name: String) -> String { [text(face), name].filter { !$0.isEmpty }.joined(separator: " ") }
}

/// Round onboarding-style Taskdesk Bot avatar with 3/4 ring, expressive eyes/mouth,
/// on-Bot status indicator in the 10-o'clock gap, and subtle orbital motion while working.
struct BotFaceView: View {
    let face: String
    var size: CGFloat = 24
    var state: BotAvatarState = .idle
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        if state == .working {
            TimelineView(.animation(minimumInterval: 1.0 / 30.0)) { ctx in
                let phase = ctx.date.timeIntervalSinceReferenceDate * (2 * .pi / 1.65)
                let dx = CGFloat(sin(phase)) * (size * 0.055)
                let dy = CGFloat(-abs(cos(phase * 0.5)) * 0.07 + 0.02) * size
                let tilt = Angle.degrees(sin(phase) * 4.0)
                let pulse = 0.72 + 0.28 * sin(phase * 1.3)
                avatarCanvas(pulse: pulse)
                    .offset(x: dx, y: dy)
                    .rotationEffect(tilt)
            }
            .frame(width: size, height: size)
        } else {
            avatarCanvas(pulse: 1)
                .frame(width: size, height: size)
        }
    }

    private func avatarCanvas(pulse: Double) -> some View {
        let isDark = scheme == .dark
        let fill = BotGlyph.fillColor(for: face, dark: isDark)
        let ringColor = Palette.ink
        let featureColor = Color(red: 0.094, green: 0.094, blue: 0.106) // design-lint: allow dark eyes on pastel Bot face
        let dotColor = state == .working ? Palette.live : BotGlyph.dotColor(for: face)
        let knockout = Palette.bg

        return Canvas { ctx, sz in
            let s = min(sz.width, sz.height) / 64.0
            let cx = sz.width / 2
            let cy = sz.height / 2
            let r = 23.0 * s

            // 1. Pastel circular face
            let faceRect = CGRect(x: cx - r, y: cy - r, width: r * 2, height: r * 2)
            ctx.fill(Path(ellipseIn: faceRect), with: .color(fill))

            // 2. Open 3/4 Taskdesk ring (gap centered near 10 o'clock ~ 215 deg)
            var ring = Path()
            ring.addArc(
                center: CGPoint(x: cx, y: cy),
                radius: r,
                startAngle: .degrees(-102),
                endAngle: .degrees(164),
                clockwise: false
            )
            ctx.stroke(ring, with: .color(ringColor), style: StrokeStyle(lineWidth: 4.1 * s, lineCap: .round))

            // 3. Eyes & mouth
            switch state {
            case .sleep:
                var leftEye = Path()
                leftEye.move(to: CGPoint(x: cx - 9.5 * s, y: cy - 1.5 * s))
                leftEye.addQuadCurve(to: CGPoint(x: cx - 3.5 * s, y: cy - 1.5 * s), control: CGPoint(x: cx - 6.5 * s, y: cy + 2.0 * s))
                var rightEye = Path()
                rightEye.move(to: CGPoint(x: cx + 3.5 * s, y: cy - 1.5 * s))
                rightEye.addQuadCurve(to: CGPoint(x: cx + 9.5 * s, y: cy - 1.5 * s), control: CGPoint(x: cx + 6.5 * s, y: cy + 2.0 * s))
                ctx.stroke(leftEye, with: .color(featureColor), style: StrokeStyle(lineWidth: 3.0 * s, lineCap: .round))
                ctx.stroke(rightEye, with: .color(featureColor), style: StrokeStyle(lineWidth: 3.0 * s, lineCap: .round))
                var mouth = Path()
                mouth.move(to: CGPoint(x: cx - 4.0 * s, y: cy + 8.0 * s))
                mouth.addLine(to: CGPoint(x: cx + 4.0 * s, y: cy + 8.0 * s))
                ctx.stroke(mouth, with: .color(featureColor), style: StrokeStyle(lineWidth: 2.8 * s, lineCap: .round))

            case .done:
                var leftEye = Path()
                leftEye.move(to: CGPoint(x: cx - 9.5 * s, y: cy - 1.5 * s))
                leftEye.addQuadCurve(to: CGPoint(x: cx - 3.5 * s, y: cy - 1.5 * s), control: CGPoint(x: cx - 6.5 * s, y: cy - 6.0 * s))
                var rightEye = Path()
                rightEye.move(to: CGPoint(x: cx + 3.5 * s, y: cy - 1.5 * s))
                rightEye.addQuadCurve(to: CGPoint(x: cx + 9.5 * s, y: cy - 1.5 * s), control: CGPoint(x: cx + 6.5 * s, y: cy - 6.0 * s))
                ctx.stroke(leftEye, with: .color(featureColor), style: StrokeStyle(lineWidth: 3.0 * s, lineCap: .round))
                ctx.stroke(rightEye, with: .color(featureColor), style: StrokeStyle(lineWidth: 3.0 * s, lineCap: .round))
                var smile = Path()
                smile.move(to: CGPoint(x: cx - 6.5 * s, y: cy + 6.5 * s))
                smile.addQuadCurve(to: CGPoint(x: cx + 6.5 * s, y: cy + 6.5 * s), control: CGPoint(x: cx, y: cy + 12.5 * s))
                ctx.stroke(smile, with: .color(featureColor), style: StrokeStyle(lineWidth: 3.2 * s, lineCap: .round))

            case .question, .passkey, .error, .limit:
                let er = 3.1 * s
                ctx.fill(Path(ellipseIn: CGRect(x: cx - 6.2 * s - er, y: cy - 3.5 * s - er, width: er * 2, height: er * 2)), with: .color(featureColor))
                ctx.fill(Path(ellipseIn: CGRect(x: cx + 6.2 * s - er, y: cy - 3.5 * s - er, width: er * 2, height: er * 2)), with: .color(featureColor))
                let mr = 2.6 * s
                ctx.fill(Path(ellipseIn: CGRect(x: cx - mr, y: cy + 8.0 * s - mr, width: mr * 2, height: mr * 2)), with: .color(featureColor))

            case .idle, .working:
                let ew = 4.2 * s
                let eh = 7.4 * s
                let lEye = RoundedRectangle(cornerRadius: ew / 2).path(in: CGRect(x: cx - 6.2 * s - ew / 2, y: cy - 3.5 * s - eh / 2, width: ew, height: eh))
                let rEye = RoundedRectangle(cornerRadius: ew / 2).path(in: CGRect(x: cx + 6.2 * s - ew / 2, y: cy - 3.5 * s - eh / 2, width: ew, height: eh))
                ctx.fill(lEye, with: .color(featureColor))
                ctx.fill(rEye, with: .color(featureColor))
                var smile = Path()
                smile.move(to: CGPoint(x: cx - 6.2 * s, y: cy + 6.2 * s))
                smile.addQuadCurve(to: CGPoint(x: cx + 6.2 * s, y: cy + 6.2 * s), control: CGPoint(x: cx, y: cy + 12.2 * s))
                ctx.stroke(smile, with: .color(featureColor), style: StrokeStyle(lineWidth: 3.2 * s, lineCap: .round))
            }

            // 4. Status indicator in the 10-o'clock gap
            let bx = cx - 17.0 * s
            let by = cy - 14.5 * s
            switch state {
            case .idle:
                let dr = 4.6 * s
                ctx.fill(Path(ellipseIn: CGRect(x: bx - dr, y: by - dr, width: dr * 2, height: dr * 2)), with: .color(dotColor))
            case .working:
                let haloR = 7.2 * s * CGFloat(0.85 + 0.25 * pulse)
                ctx.fill(Path(ellipseIn: CGRect(x: bx - haloR, y: by - haloR, width: haloR * 2, height: haloR * 2)), with: .color(dotColor.opacity(0.28 * pulse)))
                let dr = 4.8 * s
                ctx.fill(Path(ellipseIn: CGRect(x: bx - dr, y: by - dr, width: dr * 2, height: dr * 2)), with: .color(dotColor))
            case .done:
                let kr = 11.2 * s
                ctx.fill(Path(ellipseIn: CGRect(x: bx - kr, y: by - kr, width: kr * 2, height: kr * 2)), with: .color(knockout))
                let br = 9.0 * s
                ctx.stroke(Path(ellipseIn: CGRect(x: bx - br, y: by - br, width: br * 2, height: br * 2)), with: .color(Palette.inkFaint), lineWidth: 2.4 * s)
                var chk = Path()
                chk.move(to: CGPoint(x: bx - 4.0 * s, y: by + 0.5 * s))
                chk.addLine(to: CGPoint(x: bx - 1.0 * s, y: by + 3.5 * s))
                chk.addLine(to: CGPoint(x: bx + 4.5 * s, y: by - 3.2 * s))
                ctx.stroke(chk, with: .color(Palette.inkFaint), style: StrokeStyle(lineWidth: 2.4 * s, lineCap: .round, lineJoin: .round))
            case .question, .passkey:
                let kr = 11.2 * s
                ctx.fill(Path(ellipseIn: CGRect(x: bx - kr, y: by - kr, width: kr * 2, height: kr * 2)), with: .color(knockout))
                let br = 9.0 * s
                ctx.stroke(Path(ellipseIn: CGRect(x: bx - br, y: by - br, width: br * 2, height: br * 2)), with: .color(Palette.info), lineWidth: 2.4 * s)
                let q = Text("?").font(.system(size: 13.0 * s, weight: .bold)).foregroundStyle(Palette.info)
                ctx.draw(q, at: CGPoint(x: bx, y: by))
            case .error, .limit:
                let tone = state == .limit ? Palette.priority : Palette.danger
                let kr = 11.2 * s
                ctx.fill(Path(ellipseIn: CGRect(x: bx - kr, y: by - kr, width: kr * 2, height: kr * 2)), with: .color(knockout))
                let br = 9.0 * s
                ctx.stroke(Path(ellipseIn: CGRect(x: bx - br, y: by - br, width: br * 2, height: br * 2)), with: .color(tone), lineWidth: 2.4 * s)
                let bang = Text("!").font(.system(size: 13.0 * s, weight: .bold)).foregroundStyle(tone)
                ctx.draw(bang, at: CGPoint(x: bx, y: by))
            case .sleep:
                let zz = Text("zZ").font(.system(size: 11.5 * s, weight: .bold, design: .rounded)).foregroundStyle(Palette.inkMuted) // i18n-ignore: sleeping symbol
                ctx.draw(zz, at: CGPoint(x: bx - 1.0 * s, y: by - 1.0 * s))
            }
        }
    }
}

/// Settings-only Bot color picker (8 pastel swatches, circle-only; matches web/BotDetails.tsx).
struct BotFacePicker: View {
    @Binding var face: String
    @Environment(\.colorScheme) private var scheme
    private var currentColor: String { BotGlyph.colorId(face) }

    var body: some View {
        let isDark = scheme == .dark
        HStack(spacing: 10) {
            ForEach(BotGlyph.pastelChoices, id: \.id) { c in
                let active = currentColor == c.id
                Button {
                    face = BotGlyph.make("smile", c.id)
                } label: {
                    Circle()
                        .fill(isDark ? c.dark : c.light)
                        .frame(width: 28, height: 28)
                        .overlay(
                            Circle()
                                .stroke(active ? Palette.ink : Palette.line, lineWidth: active ? 2.2 : 1)
                                .padding(active ? -2.5 : 0)
                        )
                }
                .buttonStyle(.plain)
                .accessibilityLabel(c.id.isEmpty ? tr("Default") : tr(c.id))
            }
        }
        .frame(maxWidth: .infinity)
    }
}
