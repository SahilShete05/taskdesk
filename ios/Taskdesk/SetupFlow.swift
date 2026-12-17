import Foundation
import SwiftUI

// The first-time setup as data: a copy of the desktop app's wizard (web/setupflow.ts, docs/setup-flow.md), the same
// screens, edges, Back and phases. SetupFlowTests replays every phone path of web/setupflow.cases.json against it
// (.claude/rules/setup-parity.md): change web/setupflow.ts first, then this file and Android's SetupFlow.kt.
// Rules (as on the desktop):
// - Back returns to exactly the screen shown before, with the answers kept. Screens that are not shown are skipped
//   forward and back alike.
// - An edge with `commit` cannot be walked back (renting a server, connecting to it): behind it the history is empty.
// - An edge with `connect` joins the server: the flow goes on there with the server phase ticked (`onServer`).
// The titles and main buttons are the English keys of `tr` (their German in i18n/i18n-de-setup.json).

/// A screen of the wizard; the raw values are the web's ids.
enum ScreenId: String, CaseIterable, Codable {
    case whereTo = "where"
    case ownServer = "own-server"
    case host
    case hostKey = "host-key"
    case hostPlan = "host-plan"
    case progress
    case hostOther = "host-other"
    case manual
    case command
    case agent
    case invite
    case practice
    case hello
    case model
    case github
    case bring
    case computer
    case access
    case intro
}

enum PhaseId: String, Codable {
    case server, you, ai, extras, start
}

enum SetupFlow {
    /// After the last screen: the setup chat (the setup task with its checklist). A flow there has `at == nil`.
    static let end = "chat"

    /// What is true for this person and this app.
    struct Ctx: Codable, Equatable {
        /// This app can set a server up (the server phase is shown).
        var app: Bool
        /// The app is on a Taskdesk server: the server phase is done.
        var onServer: Bool
        /// "Only on this computer" exists (never on a phone).
        var canLocal: Bool
        /// The computer-use question shows (never on a phone).
        var computer: Bool
        /// The macOS permissions screen can follow (never on a phone).
        var mac: Bool
        /// There is something to bring over from this computer (never on a phone).
        var bring: Bool
        /// A keyboard: the practice of the keys shows (not on a phone).
        var keys: Bool
    }

    /// The person's answers. Each screen's forward sets its own answer.
    struct Answers: Codable, Equatable {
        /// S1: "rent", "existing" or "local".
        var `where`: String?
        /// S2b: "install" or "invite".
        var ownServer: String?
        /// S2: a hosting company Taskdesk rents at (`rent`), or "other".
        var host: String?
        /// S3: "Create the server by hand instead".
        var byHand: Bool?
        /// S6: another hosting company's id, or "agent".
        var other: String?
        /// S7 at Hostinger: set a VPS bought there up with an API key instead.
        var useKey: Bool?
        /// P1: also for code (shows GitHub).
        var dev: Bool?
        /// P5: agents may use apps on this computer.
        var computerUse: Bool?

        /// These answers with the ones of `patch` over them.
        func merged(_ patch: Answers) -> Answers {
            var out = self
            if let v = patch.`where` { out.`where` = v }
            if let v = patch.ownServer { out.ownServer = v }
            if let v = patch.host { out.host = v }
            if let v = patch.byHand { out.byHand = v }
            if let v = patch.other { out.other = v }
            if let v = patch.useKey { out.useKey = v }
            if let v = patch.dev { out.dev = v }
            if let v = patch.computerUse { out.computerUse = v }
            return out
        }
    }

    struct Edge {
        /// nil: the setup chat (the end).
        var to: ScreenId?
        /// When this edge is taken (the first whose `when` holds wins).
        var when: ((Ctx, Answers) -> Bool)? = nil
        var commit = false
        var connect = false
    }

    struct ScreenDef {
        var id: ScreenId
        /// The concept's code (S1…S9, J1, P0…P7).
        var code: String
        var phase: PhaseId
        /// The title (English, a key of `tr`; `{company}` is the hosting company's name).
        var title: String
        /// The main button (English, a key of `tr`; `{price}` from the hosting company).
        var primary: String
        /// Has a Skip next to the main button.
        var optional = false
        /// Shown for this person; default always.
        var shown: ((Ctx, Answers) -> Bool)? = nil
        var next: [Edge]
    }

    /// The server screens show only before the app has a server.
    private static let serverShown: (Ctx, Answers) -> Bool = { c, _ in c.app && !c.onServer }

    static let screens: [ScreenDef] = [
        ScreenDef(id: .whereTo, code: "S1", phase: .server, title: "Your agents need a computer that never sleeps", primary: "Continue", shown: serverShown, next: [ // i18n-ignore: a key of tr
            Edge(to: .host, when: { _, a in (a.`where` ?? "rent") == "rent" }),
            Edge(to: .ownServer, when: { _, a in a.`where` == "existing" }),
            Edge(to: .practice, when: { c, a in a.`where` == "local" && c.canLocal }),
        ]),
        ScreenDef(id: .ownServer, code: "S2b", phase: .server, title: "Is Taskdesk already on your server?", primary: "Continue", shown: serverShown, next: [ // i18n-ignore: a key of tr
            Edge(to: .command, when: { _, a in (a.ownServer ?? "install") == "install" }),
            Edge(to: .invite, when: { _, a in a.ownServer == "invite" }),
        ]),
        ScreenDef(id: .host, code: "S2", phase: .server, title: "Which hosting company should run your server?", primary: "Continue", shown: serverShown, next: [ // i18n-ignore: a key of tr
            Edge(to: .hostKey, when: { _, a in a.host != "other" }),
            Edge(to: .hostOther),
        ]),
        ScreenDef(id: .hostKey, code: "S3", phase: .server, title: "Connect your {company} account", primary: "Continue", shown: serverShown, next: [ // i18n-ignore: a key of tr
            Edge(to: .hostPlan, when: { _, a in !(a.byHand ?? false) }),
            Edge(to: .manual),
        ]),
        ScreenDef(id: .hostPlan, code: "S4", phase: .server, title: "Choose your server", primary: "Rent server for {price}/month", shown: serverShown, next: [ // i18n-ignore: a key of tr
            Edge(to: .progress, commit: true),
        ]),
        ScreenDef(id: .hostOther, code: "S6", phase: .server, title: "Which hosting company?", primary: "Continue", shown: serverShown, next: [ // i18n-ignore: a key of tr
            Edge(to: .manual, when: { _, a in a.other != "agent" }),
            Edge(to: .agent),
        ]),
        ScreenDef(id: .manual, code: "S7", phase: .server, title: "Create your server at {company}", primary: "I created the server", shown: serverShown, next: [ // i18n-ignore: a key of tr
            Edge(to: .progress, when: { _, a in !(a.useKey ?? false) }),
            Edge(to: .hostKey),
        ]),
        ScreenDef(id: .command, code: "S8", phase: .server, title: "Run one command on your server", primary: "I ran the command", shown: serverShown, next: [ // i18n-ignore: a key of tr
            Edge(to: .progress),
        ]),
        ScreenDef(id: .agent, code: "S9", phase: .server, title: "Let your coding agent set it up", primary: "I started my agent", shown: serverShown, next: [ // i18n-ignore: a key of tr
            Edge(to: .progress),
        ]),
        ScreenDef(id: .progress, code: "S5", phase: .server, title: "Setting up your server", primary: "Connect to my server", shown: serverShown, next: [ // i18n-ignore: a key of tr
            Edge(to: .practice, commit: true, connect: true),
        ]),
        ScreenDef(id: .invite, code: "J1", phase: .server, title: "Connect to your server", primary: "Connect", shown: serverShown, next: [ // i18n-ignore: a key of tr
            Edge(to: .practice, commit: true, connect: true),
        ]),
        ScreenDef(id: .practice, code: "P0", phase: .you, title: "Try the keys in the demo", primary: "Next", optional: true, shown: { c, _ in c.keys }, next: [ // i18n-ignore: a key of tr
            Edge(to: .hello),
        ]),
        ScreenDef(id: .hello, code: "P1", phase: .you, title: "What should your agents call you?", primary: "Continue", next: [ // i18n-ignore: a key of tr
            Edge(to: .model),
        ]),
        ScreenDef(id: .model, code: "P2", phase: .ai, title: "Connect your AI account", primary: "Sign in with Claude", optional: true, next: [ // i18n-ignore: a key of tr
            Edge(to: .github),
        ]),
        ScreenDef(id: .github, code: "P3", phase: .extras, title: "Connect GitHub", primary: "Continue", optional: true, shown: { _, a in a.dev ?? false }, next: [ // i18n-ignore: a key of tr
            Edge(to: .bring),
        ]),
        ScreenDef(id: .bring, code: "P4", phase: .extras, title: "Bring your work from this computer", primary: "Bring it over", optional: true, shown: { c, _ in c.bring }, next: [ // i18n-ignore: a key of tr
            Edge(to: .computer),
        ]),
        ScreenDef(id: .computer, code: "P5", phase: .extras, title: "Let agents use apps on this computer?", primary: "Continue", shown: { c, _ in c.computer }, next: [ // i18n-ignore: a key of tr
            Edge(to: .access),
        ]),
        ScreenDef(id: .access, code: "P6", phase: .extras, title: "Allow two macOS permissions", primary: "Continue", optional: true, shown: { c, a in c.mac && c.computer && !c.onServer && a.computerUse != false }, next: [ // i18n-ignore: a key of tr
            Edge(to: .intro),
        ]),
        ScreenDef(id: .intro, code: "P7", phase: .start, title: "Now let’s make Taskdesk yours", primary: "Start setup with my agent", next: [ // i18n-ignore: a key of tr
            Edge(to: nil),
        ]),
    ]

    /// The phases of the bar (their labels are keys of `tr`).
    struct Phase: Equatable {
        var id: PhaseId
        var label: String
    }

    static let phases: [Phase] = [
        Phase(id: .server, label: "Server"), // i18n-ignore: a key of tr
        Phase(id: .you, label: "You"), // i18n-ignore: a key of tr
        Phase(id: .ai, label: "AI account"), // i18n-ignore: a key of tr
        Phase(id: .extras, label: "Extras"), // i18n-ignore: a key of tr
        Phase(id: .start, label: "Start"), // i18n-ignore: a key of tr
    ]

    /// The phone apps before they have a server: the server phase as in the desktop app, nothing of a computer.
    static let phone = Ctx(app: true, onServer: false, canLocal: false, computer: false, mac: false, bring: false, keys: false)
    /// The phone apps after they joined their server (the tour P1…P7).
    static let phoneOnServer = Ctx(app: true, onServer: true, canLocal: false, computer: false, mac: false, bring: false, keys: false)

    /// The hosting companies Taskdesk rents a server at with the person's API key (electron/cloudcreate.cjs), S2's list.
    static let rent = ["hetzner", "digitalocean", "vultr", "linode"]
    /// Hostinger: Taskdesk sets up a VPS bought there with its API key (a link on its S7).
    static let keySetup = ["hostinger"]

    /// S2's recommended hosting company for a time zone: Hetzner in Europe, DigitalOcean everywhere else.
    static func recommendedHost(_ tz: String?) -> String {
        inEurope(tz) ? "hetzner" : "digitalocean"
    }

    /// A time zone in Europe (Europe/*, and the Atlantic islands that belong to European countries).
    static func inEurope(_ tz: String?) -> Bool {
        let z = tz ?? ""
        return z.hasPrefix("Europe/") || ["Atlantic/Canary", "Atlantic/Madeira", "Atlantic/Azores", "Atlantic/Faroe", "Atlantic/Reykjavik"].contains(z)
    }

    static func screen(_ id: ScreenId) -> ScreenDef {
        screens.first { $0.id == id }!
    }

    static func isShown(_ id: ScreenId, _ c: Ctx, _ a: Answers) -> Bool {
        screen(id).shown?(c, a) ?? true
    }

    /// Where the wizard is: the screen shown (nil: the setup chat), the screens shown before it and the answers.
    struct Flow: Equatable {
        var at: ScreenId?
        var history: [ScreenId]
        var answers: Answers

        /// The screen's id as in the cases ("chat" at the end).
        var atId: String { at?.rawValue ?? SetupFlow.end }
    }

    /// The edge a screen goes along with these answers (nil: none fits).
    static func edgeOf(_ id: ScreenId, _ c: Ctx, _ a: Answers) -> Edge? {
        screen(id).next.first { $0.when?(c, a) ?? true }
    }

    /// The first screen shown from `from` on (itself when shown, else along its first edge).
    private static func firstShown(_ from: ScreenId?, _ c: Ctx, _ a: Answers) -> ScreenId? {
        var at = from
        var n = 0
        while let s = at, !isShown(s, c, a), n <= screens.count {
            at = edgeOf(s, c, a)?.to
            n += 1
        }
        return at
    }

    /// The wizard's start. `at`: a screen asked for (a setup that runs already opens "progress"), used when it is shown.
    static func begin(_ c: Ctx, at: String? = nil, answers: Answers = Answers(), seed: [ScreenId] = []) -> Flow {
        if let raw = at, let id = ScreenId(rawValue: raw), isShown(id, c, answers) {
            return Flow(at: id, history: seed.filter { isShown($0, c, answers) }, answers: answers)
        }
        let first: ScreenId = !c.onServer && c.app ? .whereTo : .practice
        return Flow(at: firstShown(first, c, answers), history: [], answers: answers)
    }

    /// On to the next screen: this screen's answers first, then its edge. `connect`: the edge joins the server.
    static func forward(_ f: Flow, _ c: Ctx, _ patch: Answers = Answers()) -> (flow: Flow, connect: Bool, commit: Bool) {
        let answers = f.answers.merged(patch)
        guard let at = f.at, let e = edgeOf(at, c, answers) else {
            var same = f
            same.answers = answers
            return (same, false, false)
        }
        var after = c
        if e.connect { after.onServer = true }
        let to = firstShown(e.to, after, answers)
        let history = e.commit ? [] : f.history + [at]
        return (Flow(at: to, history: history, answers: answers), e.connect, e.commit)
    }

    /// Straight to a screen (a setup that runs already, Start over with `commit`): Back returns here.
    static func jump(_ f: Flow, to: ScreenId, commit: Bool = false) -> Flow {
        if f.at == to { return f }
        let history: [ScreenId] = commit || f.at == nil ? [] : f.history + [f.at!]
        return Flow(at: to, history: history, answers: f.answers)
    }

    /// Back: exactly the screen shown before, with every answer kept.
    static func back(_ f: Flow) -> Flow {
        guard let last = f.history.last else { return f }
        return Flow(at: last, history: Array(f.history.dropLast()), answers: f.answers)
    }

    static func canBack(_ f: Flow) -> Bool { !f.history.isEmpty }

    /// The hosting company of the screen shown: whose account S3/S4 use and whose steps S7 shows.
    static func company(_ f: Flow) -> String? {
        let trail: [ScreenId?] = f.history.map { Optional($0) } + [f.at]
        let a = f.answers
        for i in stride(from: trail.count - 1, through: 0, by: -1) {
            let s = trail[i]
            let from: ScreenId? = i >= 1 ? trail[i - 1] : nil
            if s == .hostKey { return from == .manual ? a.other : a.host }
            if s == .manual {
                if from == .hostKey {
                    let before: ScreenId? = i >= 2 ? trail[i - 2] : nil
                    return before == .manual ? a.other : a.host
                }
                return a.other
            }
        }
        return a.host
    }

    /// The phases the bar shows, in order: the server phase where the app sets a server up, Extras only when one of
    /// its screens applies.
    static func phasesOf(_ c: Ctx, _ a: Answers) -> [Phase] {
        let onlyHere = !c.onServer && a.`where` == "local"
        var probe = a
        probe.computerUse = a.computerUse ?? true
        return phases.filter { p in
            switch p.id {
            case .server: return c.app
            case .extras: return screens.contains { $0.phase == .extras && isShown($0.id, c, probe) }
            default: return true
            }
        }.map { p in p.id == .server && onlyHere ? Phase(id: p.id, label: "This computer") : p } // i18n-ignore: a key of tr
    }

    enum PhaseState: String { case done, now, todo }

    struct PhaseShown: Identifiable, Equatable {
        var id: PhaseId
        var label: String
        var state: PhaseState
    }

    /// Each phase of the bar: done, now, or still to come. On a server the server phase is done.
    static func phaseStates(_ f: Flow, _ c: Ctx) -> [PhaseShown] {
        let list = phasesOf(c, f.answers)
        let at: Int
        if let s = f.at {
            let phase = screen(s).phase
            at = list.firstIndex { $0.id == phase } ?? -1
        } else {
            at = list.count
        }
        return list.enumerated().map { i, p in
            let state: PhaseState = (p.id == .server && c.onServer) || i < at ? .done : i == at ? .now : .todo
            return PhaseShown(id: p.id, label: p.label, state: state)
        }
    }

    /// The phase bar as one line ("server:done you:now …"), as the cases write it.
    static func bar(_ f: Flow, _ c: Ctx) -> String {
        phaseStates(f, c).map { "\($0.id.rawValue):\($0.state.rawValue)" }.joined(separator: " ")
    }
}

/// The wizard's phase bar on top of every screen (web/SetupShell.tsx): each phase done (ticked), now or to come.
struct SetupPhaseBar: View {
    let flow: SetupFlow.Flow
    let ctx: SetupFlow.Ctx

    var body: some View {
        let list = SetupFlow.phaseStates(flow, ctx)
        HStack(spacing: 6) {
            ForEach(list) { p in
                VStack(alignment: .leading, spacing: 4) {
                    Capsule()
                        .fill(p.state == .todo ? Palette.line : Palette.ink)
                        .frame(height: 3)
                    HStack(spacing: 3) {
                        if p.state == .done { Image(systemName: "checkmark").font(.system(size: 9, weight: .bold)) }
                        Text(tr(p.label)).font(.caption2.weight(p.state == .now ? .semibold : .regular)).lineLimit(1)
                    }
                    .foregroundStyle(p.state == .todo ? Palette.inkFaint : Palette.ink)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(p.state == .now ? .isSelected : [])
            }
        }
    }
}

/// The wizard's one main button per screen (the desktop's primary).
struct SetupPrimaryButton: View {
    let title: String
    var disabled = false
    var busy = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 8) {
                Text(title).font(.headline)
            }
            .frame(maxWidth: .infinity).frame(height: 48)
            .background(Palette.ink, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .foregroundStyle(Palette.onInk)
            .shimmer(busy)
        }
        .buttonStyle(PressableStyle())
        .disabled(disabled || busy)
        .opacity(disabled ? 0.5 : 1)
    }
}

/// A choice card of the wizard (the desktop's TourChoice): a title, a line under it, a radio or a tick.
struct SetupChoiceRow: View {
    let selected: Bool
    let title: String
    var subtitle = ""
    var badge = ""
    var trailing = ""
    /// Several may be picked (a tick box instead of a radio).
    var multi = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(alignment: .top, spacing: 12) {
                if multi { Checkbox(on: selected, style: .title3) } else {
                    Image(systemName: selected ? "largecircle.fill.circle" : "circle").font(.title3).foregroundStyle(selected ? Palette.ink : Palette.inkFaint)
                }
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.ink)
                        if !badge.isEmpty {
                            Text(badge).font(.caption2.weight(.semibold)).foregroundStyle(Palette.live)
                                .padding(.horizontal, 6).padding(.vertical, 2)
                                .overlay(Capsule().strokeBorder(Palette.live.opacity(0.5)))
                        }
                    }
                    if !subtitle.isEmpty {
                        Text(subtitle).font(.footnote).foregroundStyle(Palette.inkMuted).fixedSize(horizontal: false, vertical: true)
                    }
                }
                Spacer(minLength: 0)
                if !trailing.isEmpty { Text(trailing).font(.footnote.weight(.semibold)).foregroundStyle(Palette.ink) }
            }
            .padding(14)
            .raisedCard()
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(selected ? Palette.ink : Color.clear, lineWidth: 1.5))
        }
        .buttonStyle(PressableStyle())
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}
