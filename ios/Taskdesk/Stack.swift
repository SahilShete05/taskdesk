import SwiftUI

// The decision stack on the phone (docs/cards.md "Decision stack"): many prepared decisions, one card at a time. The
// rules are web/stack.ts ported one to one; StackTests runs every case of web/stack.cases.json (change them together).
// The card: tap an option to pick (the next card shows at once), Skip marks the card done without an option, swipe or
// the arrows only move back and forth between cards, Undo reopens the last skipped or decided card, and the header's
// Overview lists every card with its state. Custom Instructions on a waiting card count as its answer (done, does not
// come back); "?" next to an option sends a question that waits at the end of the queue.

struct StackItem: Codable, Equatable { var label: String; var url: String? }
struct StackDecision: Codable, Equatable {
    var option: Int; var label: String; var reply: String?; var note: String?; var skip: [Int]?; var by: String?; var at: Double?; var sent: Bool?
}
struct StackCard: Codable, Equatable, Identifiable {
    var id: String
    var question: String
    var context: String?
    var links: [LinkItem]?
    var options: [Option]
    var explain: String?
    var risks: [String]?
    /// Screenshots or videos (a UI change: before and after) with a caption each, in the same order ("" for none).
    var media: [String]?
    var captions: [String]?
    /// The person's questions on the card and the agent's answers (CardQA.swift); an open one moves it to the end of
    /// the queue.
    var qa: [CardQuestion]?
    var after: [String]?
    var items: [StackItem]?
    var rev: Int
    /// open, back, decided, running, done, failed, withdrawn
    var state: String
    var decision: StackDecision?
    var note: String?
    var link: LinkItem?
    var changed: Changed?
    struct Changed: Codable, Equatable { var at: Double?; var why: String? }
}

enum Stacks {
    /// The option of a pick without an option (server/stack.ts SKIP): Skip, or the person's instructions alone.
    static let skip = -1

    struct Counts: Equatable { var total = 0, waiting = 0, decided = 0, running = 0, done = 0, failed = 0, withdrawn = 0 }

    /// A card that waits for the person: open, or brought back by the agent.
    static func waiting(_ c: StackCard) -> Bool { c.state == "open" || c.state == "back" }
    static func shown(_ cards: [StackCard]) -> [StackCard] { cards.filter { $0.state != "withdrawn" } }

    /// The stack that waits: the newest one not closed, with a card that waits (rewound ones never reach the phone).
    static func openStack(_ events: [ChatEvent]) -> ChatEvent? {
        events.last { $0.kind == "stack" && ($0.closed ?? "").isEmpty && ($0.cards ?? []).contains(where: waiting) }
    }

    /// Applies optimistic local closes so a closed stack leaves the dock at once, before the server confirms.
    static func applyingClosed(_ events: [ChatEvent], closed: [String: String]) -> [ChatEvent] {
        guard !closed.isEmpty else { return events }
        return events.map { e in
            guard e.kind == "stack", (e.closed ?? "").isEmpty, let reason = closed[e.id] else { return e }
            var copy = e
            copy.closed = reason
            return copy
        }
    }

    /// A card with a question the agent has not answered yet (server/cardqa.ts): it waits at the end of the queue and
    /// comes back with the answer.
    static func asking(_ c: StackCard) -> Bool { CardQA.hasOpen(c.qa) }

    /// The waiting cards in the order the person goes through them: the stack's order, the skipped ones after them (in
    /// skip order), and last the ones with an open question (in the stack's order).
    static func queue(_ cards: [StackCard], skipped: [String] = []) -> [String] {
        let waitCards = cards.filter(waiting)
        let askingIds = waitCards.filter(asking).map(\.id)
        let wait = waitCards.map(\.id).filter { !askingIds.contains($0) }
        let later = skipped.filter { wait.contains($0) }
        return wait.filter { !later.contains($0) } + later + askingIds
    }

    static func current(_ cards: [StackCard], skipped: [String] = [], at: String? = nil) -> StackCard? {
        let s = shown(cards)
        if let at, let c = s.first(where: { $0.id == at }) { return c }
        guard let first = queue(cards, skipped: skipped).first else { return nil }
        return s.first { $0.id == first }
    }

    static func next(_ cards: [StackCard], skipped: [String], from: String?) -> String? {
        let q = queue(cards, skipped: skipped).filter { $0 != from }
        guard !q.isEmpty else { return nil }
        let order = shown(cards).map(\.id)
        let at = from.flatMap { order.firstIndex(of: $0) } ?? -1
        return q.first { (order.firstIndex(of: $0) ?? -1) > at && !skipped.contains($0) } ?? q[0]
    }

    static func previous(_ cards: [StackCard], from: String?) -> String? {
        let order = shown(cards).map(\.id)
        let i = from.flatMap { order.firstIndex(of: $0) } ?? order.count
        return i > 0 ? order[i - 1] : nil
    }

    /// Move back or forth along the shown cards (wrapping), without deciding or deferring anything.
    static func navigate(_ cards: [StackCard], from: String?, direction: Int) -> String? {
        let order = shown(cards).map(\.id)
        guard order.count >= 2 else { return from ?? order.first }
        let i = from.flatMap { order.firstIndex(of: $0) } ?? 0
        return order[(i + direction + order.count) % order.count]
    }

    static func waitsFor(_ cards: [StackCard], _ c: StackCard) -> [String] {
        (c.after ?? []).filter { id in cards.first { $0.id == id }.map(waiting) ?? false }
    }

    static func counts(_ cards: [StackCard]) -> Counts {
        let n = { (f: (StackCard) -> Bool) in cards.filter(f).count }
        return Counts(total: shown(cards).count, waiting: n(waiting),
                      decided: n { ["decided", "running", "done", "failed"].contains($0.state) },
                      running: n { $0.state == "running" }, done: n { $0.state == "done" }, failed: n { $0.state == "failed" },
                      withdrawn: n { $0.state == "withdrawn" })
    }

    static func position(_ cards: [StackCard], _ id: String) -> (n: Int, of: Int) {
        let s = shown(cards)
        return ((s.firstIndex { $0.id == id } ?? -1) + 1, s.count)
    }

    /// The word for a state (English, the key for tr()).
    static func word(_ state: String) -> String { state == "back" ? "came back" : state }

    /// "1 done · 1 running · 3 wait · 1 withdrawn" (English, like web/stack.ts stackLine; the cases check it).
    static func line(_ cards: [StackCard]) -> String {
        let c = counts(cards)
        var parts: [String] = []
        if c.done > 0 { parts.append("\(c.done) done") }
        if c.running > 0 { parts.append("\(c.running) running") }
        let decidedOnly = c.decided - c.running - c.done - c.failed
        if decidedOnly > 0 { parts.append("\(decidedOnly) decided") }
        if c.failed > 0 { parts.append("\(c.failed) failed") }
        if c.waiting > 0 { parts.append("\(c.waiting) wait\(c.waiting == 1 ? "s" : "")") }
        if c.withdrawn > 0 { parts.append("\(c.withdrawn) withdrawn") }
        return parts.isEmpty ? "empty" : parts.joined(separator: " · ")
    }

    /// The same line in the app's language.
    static func shownLine(_ cards: [StackCard]) -> String {
        let c = counts(cards)
        var parts: [String] = []
        if c.done > 0 { parts.append(tr("{n} done", ["n": c.done])) }
        if c.running > 0 { parts.append(tr("{n} running", ["n": c.running])) }
        let decidedOnly = c.decided - c.running - c.done - c.failed
        if decidedOnly > 0 { parts.append(tr("{n} decided", ["n": decidedOnly])) }
        if c.failed > 0 { parts.append(tr("{n} failed", ["n": c.failed])) }
        if c.waiting > 0 { parts.append(tr("{n} wait", ["n": c.waiting])) }
        if c.withdrawn > 0 { parts.append(tr("{n} withdrawn", ["n": c.withdrawn])) }
        return parts.joined(separator: " · ")
    }

    /// "undo" while the agent has not started it, "ask" once it runs or is done, nil without a decision.
    static func undoKind(_ c: StackCard) -> String? {
        guard c.decision != nil else { return nil }
        return c.state == "decided" ? "undo" : c.state == "withdrawn" ? nil : "ask"
    }

    static func color(_ state: String) -> Color {
        switch state {
        case "back": return Palette.warn
        case "decided": return Palette.inkMuted
        case "running": return Palette.info
        case "done": return Palette.live
        case "failed": return Palette.danger
        default: return Palette.surfaceStrong
        }
    }
}

/// The stack's waiting card in the dock. `pick` sends the pick (with its note and the items left out) and throws the
/// server's refusal (a changed card, someone else decided); `undo` takes a decision back or asks the agent to.
struct StackDockCard: View {
    let event: ChatEvent
    let pick: (StackCard, Int, String?, [Int]) async throws -> Void
    let undo: (StackCard) async throws -> Void
    /// A question on a card (the text; the option's index, nil for the whole card): the agent answers into the card.
    let ask: (StackCard, String, Int?) async throws -> Void
    /// Close the stack without deciding the rest (optimistic: leaves the dock at once, rolls back on refusal).
    let close: () -> Void

    /// Where the question field is open: the whole card or one option.
    enum AskOn: Equatable { case card, option(Int) }

    @State private var at: String?
    /// Cards decided or skipped in this stack (newest last), so Undo reopens the most recent one.
    @State private var undoIds: [String] = []
    /// The card on screen stays there while the stack changes under it (an answer brings another card back to its
    /// place in the queue): the waiting card shown last, until the person moves on.
    @State private var pin: String?
    @State private var askOn: AskOn?
    /// "Asked about b. It comes back with the answer.", shown on the next card.
    @State private var info: (card: String, text: String)?
    @State private var plain = false
    @State private var overview = false
    @State private var note = ""
    @State private var noteOpen = false
    @State private var leftOut: [Int] = []
    @State private var error: String?
    /// The last waiting card was picked: the card says the answers go out (then went out) instead of staying as it was
    /// until the server's update takes the stack away, so a tap on the last card never looks lost (web/Stack.tsx).
    @State private var finishing: Finishing?
    enum Finishing { case sending, sent }

    private var cards: [StackCard] { event.cards ?? [] }
    private var pinned: String? { pin.flatMap { p in (cards.contains { $0.id == p && Stacks.waiting($0) }) ? p : nil } }
    private var card: StackCard? { Stacks.current(cards, skipped: [], at: at ?? pinned) }
    private var canUndo: Bool { cards.contains { Stacks.undoKind($0) != nil } }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            header
            dots
            if overview {
                StackOverview(cards: cards) { id in go(id); overview = false }
            } else if let f = finishing {
                HStack(spacing: 8) {
                    if f != .sending { Image(systemName: "checkmark").foregroundStyle(Palette.live) }
                    Text(f == .sending ? tr("All decided. Sending your answers to the agent…") : tr("All decided. Your answers go to the agent."))
                        .font(.callout)
                        .shimmer(f == .sending)
                }
                .padding(.vertical, 6)
            } else if let c = card {
                cardBody(c)
            } else {
                Text(tr("Every card is decided. The agent works on them; their state shows in the overview.")).font(.callout).foregroundStyle(Palette.inkMuted)
            }
        }
        .padding(14)
        .background(Palette.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Palette.line, lineWidth: 0.5))
        .gesture(DragGesture(minimumDistance: 30).onEnded { v in
            guard !overview, abs(v.translation.width) > abs(v.translation.height) else { return }
            if v.translation.width < -60 { navigate(1) } else if v.translation.width > 60 { navigate(-1) }
        })
        .onChange(of: card?.id) { _, _ in note = ""; noteOpen = false; leftOut = []; plain = false; askOn = nil; pinShown() }
        // A card that waits again after the answers went out (the agent brought one back, a pick was undone) shows.
        .onChange(of: cards.filter(Stacks.waiting).map(\.id)) { _, ids in if finishing == .sent && !ids.isEmpty { finishing = nil } }
        .onAppear { pinShown() }
    }

    private var header: some View {
        HStack(spacing: 8) {
            Text(event.title ?? tr("Decisions")).font(.subheadline.weight(.semibold)).lineLimit(1)
            if let c = card {
                let p = Stacks.position(cards, c.id)
                Text(tr("{n} of {of}", ["n": p.n, "of": p.of]) + " · " + tr("{n} wait", ["n": Stacks.counts(cards).waiting]))
                    .font(.caption).foregroundStyle(Palette.inkFaint).lineLimit(1)
            }
            Spacer(minLength: 4)
            Button(overview ? tr("Back to the card") : tr("Overview")) { withAnimation(Motion.tap) { overview.toggle() } }
                .font(.caption.weight(.semibold)).foregroundStyle(Palette.ink)
            if finishing == nil {
                Button { close() } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(Palette.inkFaint)
                        .frame(width: 28, height: 28)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(tr("Close decision stack"))
            }
        }
    }

    private var dots: some View {
        FlowLayout(spacing: 4) {
            ForEach(Stacks.shown(cards)) { c in
                RoundedRectangle(cornerRadius: 2).fill(Stacks.color(c.state))
                    .frame(width: 12, height: 12)
                    .overlay(RoundedRectangle(cornerRadius: 2).strokeBorder(c.id == card?.id ? Palette.ink : Palette.line, lineWidth: c.id == card?.id ? 2 : 0.5))
                    .onTapGesture { overview = false; go(c.id) }
                    .accessibilityLabel(c.id + ": " + tr(Stacks.word(c.state)))
            }
        }
    }

    @ViewBuilder private func cardBody(_ c: StackCard) -> some View {
        let waits = Stacks.waiting(c)
        HStack(spacing: 6) {
            Text(c.id).font(.caption.monospaced()).foregroundStyle(Palette.inkFaint)
            if !waits { StackStateTag(state: c.state) }
        }
        if c.state == "back", let n = c.note { banner("↩ " + tr("Came back") + ": " + n, Palette.warn.opacity(0.14)) }
        if waits, let ch = c.changed { banner("↻ " + tr("Changed by the agent") + (ch.why.map { ": " + $0 } ?? ""), Palette.infoSoft) }
        let blocked = Stacks.waitsFor(cards, c)
        if !blocked.isEmpty { banner("⏸ " + tr("Waits for {ids}. You can still decide it now.", ["ids": blocked.joined(separator: ", ")]), Palette.surfaceHover) }
        if Stacks.asking(c) { banner("? " + tr("Your question is with the agent. The answer shows here; decide the other cards meanwhile."), Palette.infoSoft) }
        if let info, info.card != c.id { banner(info.text, Palette.surfaceHover) }
        if let error { banner(error, Palette.dangerSoft) }
        Markdown(text: c.question).font(.callout.weight(.semibold))
        if let ctx = c.context, !ctx.isEmpty { Markdown(text: ctx).font(.callout).foregroundStyle(Palette.inkMuted) }
        if let media = c.media, !media.isEmpty { MediaList(paths: media, captions: c.captions) }
        if let links = c.links, !links.isEmpty { LinkChips(links: links) }
        QuestionThread(qa: c.qa, option: nil)
        if let items = c.items, !items.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                ForEach(Array(items.enumerated()), id: \.offset) { i, it in
                    HStack {
                        Button {
                            if leftOut.contains(i) { leftOut.removeAll { $0 == i } } else { leftOut.append(i) }
                        } label: {
                            Label { Text(it.label) } icon: { Checkbox(on: !leftOut.contains(i), style: .callout) }.font(.callout)
                        }
                        .disabled(!waits).foregroundStyle(Palette.ink)
                        if let raw = it.url, let url = URL(string: raw), ["https", "http"].contains(url.scheme?.lowercased() ?? ""), url.host != nil {
                            Spacer()
                            Link(destination: url) {
                                Image(systemName: "arrow.up.right.square").frame(width: 44, height: 44)
                            }.accessibilityLabel(tr("Open") + " " + it.label)
                        }
                    }
                }
            }
        }
        if plain { plainWords(c) }
        if waits {
            VStack(spacing: 0) {
                ForEach(Array(c.options.enumerated()), id: \.offset) { k, o in
                    HStack(spacing: 4) {
                        DockOption(label: o.label, description: o.description, primary: k == 0, tag: k == 0 ? tr("Recommended") : nil, note: !noteText.isEmpty,
                                   noteLabel: tr("{label} + instructions", ["label": o.label])) {
                            choose(c, k)
                        }
                        ExplainButton(onDark: k == 0, asked: !CardQA.questions(c.qa, option: k).isEmpty) {
                            withAnimation(Motion.tap) { askOn = askOn == .option(k) ? nil : .option(k) }
                        }
                    }
                    .background(k == 0 ? Palette.ink : Color.clear)
                    if askOn == .option(k) {
                        AskField(onSend: { text in askNow(c, text, k) }, onClose: { askOn = nil })
                    }
                    QuestionThread(qa: c.qa, option: k)
                    if k < c.options.count - 1 { Divider() }
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Palette.line, lineWidth: 0.5))
        } else {
            VStack(alignment: .leading, spacing: 6) {
                Text(c.decision.map { tr("Your answer: {label}", ["label": $0.label]) } ?? tr(Stacks.word(c.state))).font(.callout)
                if let n = c.note { Text(n).font(.caption).foregroundStyle(Palette.inkMuted) }
                if let l = c.link { LinkChips(links: [l]) }
                if let k = Stacks.undoKind(c) {
                    Button(k == "undo" ? tr("Change answer") : tr("Ask to undo")) { Task { await takeBack(c) } }
                        .font(.callout.weight(.semibold)).buttonStyle(.bordered)
                }
            }
        }
        if noteOpen { instructions(c, waits: waits) }
        HStack(alignment: .center, spacing: 8) {
            // Small chips, each its own shape (ChipButtonStyle; on while open): four plain words in a row read as one line.
            FlowLayout(spacing: 6) {
                Button(plain ? tr("Hide plain words") : tr("Plain words")) { withAnimation(Motion.tap) { plain.toggle() } }
                    .buttonStyle(ChipButtonStyle(on: plain, size: .sm))
                // Custom Instructions (web Stack.tsx): closing empties the field, so no hidden text goes with a pick.
                Button(tr("Custom Instructions")) { withAnimation(Motion.tap) { if noteOpen { note = "" }; noteOpen.toggle() } }
                    .buttonStyle(ChipButtonStyle(on: noteOpen, size: .sm))
                if waits {
                    Button(tr("Skip")) { skip() }.buttonStyle(ChipButtonStyle(size: .sm))
                }
                if canUndo {
                    Button(tr("Undo")) { undoLast() }.buttonStyle(ChipButtonStyle(size: .sm))
                }
            }
            Spacer(minLength: 0)
            if Stacks.shown(cards).count > 1 {
                HStack(spacing: 12) {
                    Button { navigate(-1) } label: { Image(systemName: "chevron.left") }
                        .accessibilityLabel(tr("Previous card"))
                    Button { navigate(1) } label: { Image(systemName: "chevron.right") }
                        .accessibilityLabel(tr("Next card"))
                }
            }
        }
        .font(.caption.weight(.semibold)).foregroundStyle(Palette.inkMuted)
    }

    private var noteText: String { note.trimmingCharacters(in: .whitespacesAndNewlines) }

    /// The Custom Instructions field: on a waiting card, Send counts as the card's answer (done, does not come back);
    /// on a decided card it asks the agent; a pick takes the text along. Closing the field empties it.
    @ViewBuilder private func instructions(_ c: StackCard, waits: Bool) -> some View {
        VStack(alignment: .trailing, spacing: 6) {
            TextField(waits ? tr("Send instructions or pick an option to attach them") : tr("Write instructions"), text: $note, axis: .vertical)
                .lineLimit(1...4).textFieldStyle(.roundedBorder).font(.callout)
                .accessibilityLabel(tr("Custom Instructions"))
            Button(tr("Send instructions")) {
                let text = noteText
                guard !text.isEmpty else { return }
                note = ""; noteOpen = false
                if waits { choose(c, Stacks.skip, instructions: text) }
                else { askNow(c, text, nil) }
            }
            .font(.callout.weight(.semibold)).buttonStyle(.bordered).disabled(noteText.isEmpty)
        }
    }

    @ViewBuilder private func plainWords(_ c: StackCard) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(c.explain == nil ? tr("The agent wrote no plain words for this card.") : tr("In plain words")).font(.caption.weight(.semibold)).foregroundStyle(Palette.inkMuted)
            if let e = c.explain { Markdown(text: e).font(.callout) }
            if c.qa?.contains(where: { $0.option == nil && $0.q == "Explain this card before I decide." }) != true {
                Button(tr("Ask the agent to explain more")) { askNow(c, "", nil) }
                    .disabled(Stacks.asking(c))
            }
            if let r = c.risks, !r.isEmpty {
                Text(tr("Risks")).font(.caption.weight(.semibold)).foregroundStyle(Palette.inkMuted).padding(.top, 4)
                ForEach(r, id: \.self) { Text("• " + $0).font(.callout) }
            }
        }
        .padding(10).frame(maxWidth: .infinity, alignment: .leading)
        .background(Palette.surfaceHover, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
    }

    private func banner(_ text: String, _ fill: Color) -> some View {
        Text(text).font(.footnote).padding(.horizontal, 10).padding(.vertical, 6)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(fill, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
    }

    private func go(_ id: String?) {
        error = nil
        at = id
        if id == nil { pin = nil }
    }
    /// Keeps the waiting card on screen as the pinned one (web Stack.tsx `pin`).
    private func pinShown() {
        if let c = card, Stacks.waiting(c), c.id != pin { pin = c.id }
    }

    /// A question on the card or one of its options: it goes to the agent and the person goes on with the next card;
    /// this one comes back with the answer (Stacks.queue).
    private func askNow(_ c: StackCard, _ text: String, _ index: Int?) {
        error = nil
        let next = Stacks.waiting(c) ? Stacks.next(cards, skipped: [], from: c.id) : nil
        Task {
            do {
                try await ask(c, text, index)
                if let next, next != c.id {
                    info = (c.id, tr("Asked about {card}. It comes back with the answer.", ["card": c.id]))
                    withAnimation(Motion.tap) { go(next) }
                } else {
                    info = nil
                }
            } catch {
                Haptics.error()
                self.error = error.localizedDescription
            }
        }
    }
    private func skip() {
        guard let c = card, Stacks.waiting(c) else { return }
        choose(c, Stacks.skip)
    }
    private func navigate(_ direction: Int) {
        guard let next = Stacks.navigate(cards, from: card?.id, direction: direction) else { return }
        withAnimation(Motion.tap) { go(next) }
    }

    private func choose(_ c: StackCard, _ k: Int, instructions: String? = nil) {
        guard finishing == nil else { return }
        let n = instructions ?? noteText
        let out = leftOut
        let next = Stacks.next(cards, skipped: [], from: c.id)
        let last = next == nil || next == c.id
        Haptics.decide()
        withAnimation(Motion.tap) {
            if last { finishing = .sending }
            go(last ? nil : next)
        }
        Task {
            do {
                try await pick(c, k, n.isEmpty ? nil : n, out)
                undoIds.removeAll { $0 == c.id }
                undoIds.append(c.id)
                if last { withAnimation(Motion.tap) { finishing = .sent } }
            } catch {
                Haptics.error()
                if last { finishing = nil }
                at = c.id
                self.error = error.localizedDescription
            }
        }
    }

    private func undoLast() {
        let target = undoIds.reversed().compactMap { id in cards.first { $0.id == id && Stacks.undoKind($0) != nil } }.first
            ?? card.flatMap { Stacks.undoKind($0) != nil ? $0 : nil }
            ?? cards.last { Stacks.undoKind($0) != nil }
        guard let target else { return }
        undoIds.removeAll { $0 == target.id }
        Task {
            await takeBack(target)
            withAnimation(Motion.tap) {
                finishing = nil
                overview = false
                go(target.id)
            }
        }
    }

    private func takeBack(_ c: StackCard) async {
        do { try await undo(c) } catch { self.error = error.localizedDescription }
    }
}

struct StackStateTag: View {
    let state: String
    var body: some View {
        Text(tr(Stacks.word(state))).font(.caption2.weight(.semibold))
            .padding(.horizontal, 6).padding(.vertical, 2)
            .foregroundStyle(state == "open" || state == "withdrawn" ? Palette.inkMuted : Palette.onInk)
            .background(state == "open" || state == "withdrawn" ? Palette.surfaceHover : Stacks.color(state), in: Capsule())
    }
}

/// Every card with its state and answer: the dock's overview and, folded in the chat, the stack's row.
struct StackOverview: View {
    let cards: [StackCard]
    var onGo: ((String) -> Void)? = nil
    var allowWithdrawn: Bool = false
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(cards) { c in
                let clickable = onGo != nil && (allowWithdrawn || c.state != "withdrawn")
                Button { onGo?(c.id) } label: {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        StackStateTag(state: c.state)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(c.question).font(.callout).multilineTextAlignment(.leading).foregroundStyle(Palette.ink)
                            if let n = c.note { Text(n).font(.caption).foregroundStyle(Palette.inkMuted) }
                        }
                        Spacer(minLength: 4)
                        if let d = c.decision {
                            VStack(alignment: .trailing, spacing: 2) {
                                Text(d.label).font(.caption.weight(.semibold)).foregroundStyle(Palette.inkMuted)
                                if let n = d.note, !n.isEmpty {
                                    Text(n).font(.caption2).foregroundStyle(Palette.inkFaint).multilineTextAlignment(.trailing)
                                }
                            }
                        }
                    }
                    .padding(.vertical, 7).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(!clickable)
                Divider()
            }
        }
    }
}

/// One card of a past decision stack, opened read-only from StackRow so every detail stays inspectable afterwards.
private struct PastStackCard: View {
    let cards: [StackCard]
    let card: StackCard
    let onBack: () -> Void
    let onGo: (String) -> Void

    private var index: Int { cards.firstIndex { $0.id == card.id } ?? 0 }
    private func step(_ dir: Int) {
        guard cards.count > 1 else { return }
        onGo(cards[(index + dir + cards.count) % cards.count].id)
    }

    var body: some View {
        let skipped = Set(card.decision?.skip ?? [])
        VStack(alignment: .leading, spacing: 10) {
            Divider()
            HStack(spacing: 8) {
                Button { withAnimation(Motion.tap) { onBack() } } label: {
                    HStack(spacing: 4) {
                        Image(systemName: "chevron.left").font(.caption2.weight(.semibold))
                        Text(tr("Overview")).font(.caption.weight(.semibold))
                    }
                    .foregroundStyle(Palette.inkMuted)
                }
                .buttonStyle(.plain)
                Spacer(minLength: 4)
                Text(tr("{n} of {of}", ["n": index + 1, "of": cards.count])).font(.caption).foregroundStyle(Palette.inkFaint)
                if cards.count > 1 {
                    Button { withAnimation(Motion.tap) { step(-1) } } label: {
                        Image(systemName: "chevron.left").font(.caption.weight(.semibold)).frame(width: 28, height: 28)
                    }.buttonStyle(.plain).foregroundStyle(Palette.inkMuted).accessibilityLabel(tr("Previous card"))
                    Button { withAnimation(Motion.tap) { step(1) } } label: {
                        Image(systemName: "chevron.right").font(.caption.weight(.semibold)).frame(width: 28, height: 28)
                    }.buttonStyle(.plain).foregroundStyle(Palette.inkMuted).accessibilityLabel(tr("Next card"))
                }
            }
            HStack(spacing: 6) {
                Text(card.id).font(.caption.monospaced()).foregroundStyle(Palette.inkFaint)
                StackStateTag(state: card.state)
            }
            Markdown(text: card.question).font(.callout.weight(.semibold))
            if let ctx = card.context, !ctx.isEmpty { Markdown(text: ctx).font(.callout).foregroundStyle(Palette.inkMuted) }
            if let media = card.media, !media.isEmpty { MediaList(paths: media, captions: card.captions) }
            if let links = card.links, !links.isEmpty { LinkChips(links: links) }
            QuestionThread(qa: card.qa, option: nil)
            if let items = card.items, !items.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(Array(items.enumerated()), id: \.offset) { i, it in
                        let leftOut = skipped.contains(i)
                        HStack(spacing: 8) {
                            Image(systemName: leftOut ? "circle.fill" : "checkmark").font(.system(size: leftOut ? 5 : 11, weight: .bold))
                                .frame(width: 14).foregroundStyle(leftOut ? Palette.line : Palette.ink)
                            Text(it.label).font(.subheadline).strikethrough(leftOut).foregroundStyle(leftOut ? Palette.inkFaint : Palette.ink)
                        }
                    }
                }
            }
            if !card.options.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(Array(card.options.enumerated()), id: \.offset) { k, o in
                        let picked = card.decision?.option == k
                        HStack(spacing: 8) {
                            Image(systemName: picked ? "checkmark" : "circle.fill").font(.system(size: picked ? 11 : 5, weight: .bold))
                                .frame(width: 14).foregroundStyle(picked ? Palette.ink : Palette.line)
                            Text(o.label + (o.description.map { $0.isEmpty ? "" : " · " + $0 } ?? ""))
                                .font(.subheadline.weight(picked ? .semibold : .regular)).foregroundStyle(picked ? Palette.ink : Palette.inkFaint)
                        }
                        QuestionThread(qa: card.qa, option: k)
                    }
                }
            }
            if card.decision?.option == Stacks.skip || !(card.decision?.note ?? "").isEmpty || !(card.note ?? "").isEmpty || card.link != nil {
                VStack(alignment: .leading, spacing: 4) {
                    if let d = card.decision, d.option == Stacks.skip {
                        Text(tr("Your answer: {label}", ["label": d.label])).font(.subheadline.weight(.medium)).foregroundStyle(Palette.ink)
                    }
                    if let dn = card.decision?.note, !dn.isEmpty {
                        Text(dn).font(.subheadline).foregroundStyle(Palette.inkMuted)
                            .padding(.leading, 10).overlay(alignment: .leading) { Rectangle().fill(Palette.line).frame(width: 2) }
                    }
                    if let n = card.note, !n.isEmpty { Text(n).font(.caption).foregroundStyle(Palette.inkMuted) }
                    if let l = card.link { LinkChips(links: [l]) }
                }
            }
            if !(card.explain ?? "").isEmpty || !(card.risks ?? []).isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    if let ex = card.explain, !ex.isEmpty {
                        Text(tr("In plain words")).font(.caption.weight(.semibold)).foregroundStyle(Palette.inkMuted)
                        Markdown(text: ex).font(.callout)
                    }
                    if let r = card.risks, !r.isEmpty {
                        Text(tr("Risks")).font(.caption.weight(.semibold)).foregroundStyle(Palette.inkMuted)
                        ForEach(r, id: \.self) { Text("• " + $0).font(.callout) }
                    }
                }
                .padding(10).frame(maxWidth: .infinity, alignment: .leading)
                .background(Palette.surfaceHover, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            }
        }
    }
}

/// Where the stack stays in the chat once finished or closed: one line with the counts; a tap shows every card and lets
/// the person inspect each card in full.
struct StackRow: View {
    let event: ChatEvent
    @State private var open = false
    @State private var selectedId: String? = nil
    private var cards: [StackCard] { event.cards ?? [] }
    private var selected: StackCard? { selectedId.flatMap { id in cards.first { $0.id == id } } }
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button {
                withAnimation(Motion.tap) {
                    if open { selectedId = nil }
                    open.toggle()
                }
            } label: {
                HStack(spacing: 8) {
                    Text(tr("Decisions") + " · " + (event.title ?? "")).font(.subheadline.weight(.semibold)).lineLimit(1)
                    Spacer(minLength: 4)
                    Text(Stacks.shownLine(cards) + ((event.closed ?? "").isEmpty ? "" : " · " + (event.closed ?? ""))).font(.caption).foregroundStyle(Palette.inkFaint).lineLimit(1)
                    Image(systemName: open ? "chevron.up" : "chevron.down").font(.caption2.weight(.semibold)).foregroundStyle(Palette.inkFaint)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain).foregroundStyle(Palette.ink)
            if open {
                if let card = selected {
                    PastStackCard(cards: cards, card: card, onBack: { selectedId = nil }, onGo: { selectedId = $0 })
                } else {
                    StackOverview(cards: cards, onGo: { id in withAnimation(Motion.tap) { selectedId = id } }, allowWithdrawn: true)
                }
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 9)
        .background(Palette.surface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Palette.line, lineWidth: 0.5))
    }
}
