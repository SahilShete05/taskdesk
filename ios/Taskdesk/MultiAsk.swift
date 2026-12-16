import SwiftUI

// A card with several questions (ask_user `more`), like the web's DockPages (web/multiask.ts): one page per question
// ("1 of 3"), radio buttons or tick boxes, "Other" with a text field, Skip, and Next / Submit. All answers go to the
// agent as one message in the web's format. The rules run every case of web/multiask.cases.json (MultiAskTests).

/// One question of the card (ask_user `more`, and the card's own question as page 1).
struct AskPage: Codable, Hashable {
    var question: String
    var options: [Option]
    var multi: Bool?
}

/// One page's state: the picked option indices, the Other text (`other` non-nil: Other is picked) and Skip.
struct AskPageState: Equatable, Codable {
    var picked: [Int] = []
    var other: String? = nil
    var skipped = false
}

/// What the person typed or picked on an open card (the pages of a card with several questions, a card's form), kept on
/// this phone per card like the reply box's draft (Drafts): leaving the task or closing the app never loses it. Only an
/// open card reads it back, so an answered card's draft does nothing; drafts older than 30 days go (web/carddraft.ts).
enum CardDrafts {
    private static let prefix = "carddraft."
    private static let keep: TimeInterval = 30 * 24 * 3600
    private struct Saved<T: Codable>: Codable { var t: Double; var v: T }
    private struct Stamp: Decodable { var t: Double }

    static func load<T: Codable>(_ id: String, _ part: String, as: T.Type) -> T? {
        guard let data = UserDefaults.standard.data(forKey: prefix + id + "." + part) else { return nil }
        return (try? JSONDecoder().decode(Saved<T>.self, from: data))?.v
    }

    /// Saves a part of card `id` (nil removes it) and drops drafts older than 30 days.
    static func save<T: Codable>(_ id: String, _ part: String, _ value: T?) {
        let d = UserDefaults.standard, key = prefix + id + "." + part, now = Date().timeIntervalSince1970
        if let value, let data = try? JSONEncoder().encode(Saved(t: now, v: value)) { d.set(data, forKey: key) } else { d.removeObject(forKey: key) }
        for (k, v) in d.dictionaryRepresentation() where k.hasPrefix(prefix) && k != key {
            let t = (v as? Data).flatMap { try? JSONDecoder().decode(Stamp.self, from: $0) }?.t ?? 0
            if now - t > keep { d.removeObject(forKey: k) }
        }
    }
}

/// The pages' draft: the shown page and each page's state.
struct PagesDraft: Codable { var at: Int; var states: [AskPageState] }

enum MultiAsk {
    /// The pages of a card: its own question first (reminders are not answers), then the `more` questions.
    static func pages(question: String, options: [Option], multi: Bool?, more: [AskPage]?) -> [AskPage] {
        let own = AskPage(question: question, options: options.filter { !$0.isRemind }, multi: multi)
        return [own] + (more ?? []).map { AskPage(question: $0.question, options: $0.options.filter { !$0.isRemind }, multi: $0.multi) }
    }

    static func pages(_ e: ChatEvent) -> [AskPage] { pages(question: e.question ?? "", options: e.options ?? [], multi: e.multi, more: e.more) }

    /// A card that shows as pages: it has `more` questions and options of its own (web Dock.tsx `paged`).
    static func paged(_ e: ChatEvent) -> Bool { !(e.more ?? []).isEmpty && (e.options ?? []).contains { !$0.isRemind } && e.proposal == nil }

    /// Picks option `i` (or Other, i = -1): a single-choice page keeps only it, a multi page toggles it.
    static func pick(_ page: AskPage, _ s: AskPageState, _ i: Int) -> AskPageState {
        if page.multi != true {
            return i < 0 ? AskPageState(picked: [], other: s.other ?? "", skipped: false) : AskPageState(picked: [i], other: nil, skipped: false)
        }
        var n = s
        n.skipped = false
        if i < 0 { n.other = s.other == nil ? "" : nil; return n }
        n.picked = s.picked.contains(i) ? s.picked.filter { $0 != i } : (s.picked + [i]).sorted()
        return n
    }

    private static func trim(_ s: String) -> String { s.trimmingCharacters(in: .whitespacesAndNewlines) }

    /// A page counts as answered when it has a pick, a written Other, or was skipped.
    static func answered(_ s: AskPageState) -> Bool { s.skipped || !s.picked.isEmpty || !trim(s.other ?? "").isEmpty }

    /// What one page says: the picks' replies (or labels), the Other text, or "(skipped)".
    static func answer(_ page: AskPage, _ s: AskPageState) -> String {
        if s.skipped || !answered(s) { return "(skipped)" }
        var parts = s.picked.compactMap { page.options[safe: $0] }.map { trim(($0.reply?.isEmpty == false ? $0.reply! : $0.label)) }
        if let o = s.other, !trim(o).isEmpty { parts.append(trim(o)) }
        return parts.joined(separator: "; ")
    }

    private static func strip(_ q: String) -> String {
        q.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression).trimmingCharacters(in: .whitespaces)
    }

    /// The one message to the agent: each question with its answer.
    static func text(_ pages: [AskPage], _ states: [AskPageState]) -> String {
        pages.enumerated().map { i, p in "\(i + 1). \(strip(p.question))\n→ \(answer(p, states[safe: i] ?? AskPageState()))" }.joined(separator: "\n\n")
    }

    /// The message Submit sends for this card (`text`): it repeats the questions, so it holds a "?" but answers the
    /// card; never a side question (web/multiask.ts `isPagedAnswer`).
    static func isPagedAnswer(_ e: ChatEvent, _ text: String) -> Bool {
        guard !(e.more ?? []).isEmpty else { return false }
        return text.trimmingCharacters(in: .whitespacesAndNewlines).hasPrefix("1. \(strip(e.question ?? ""))\n→ ")
    }
}

/// The pages of a several-questions card in the dock: the question, "‹ 1 of 3 ›", the options as radio buttons or
/// tick boxes, Other with a text field, Skip, and Next / Submit. Submit sends once.
struct DockPages: View {
    let event: ChatEvent
    let send: (String) -> Void
    @State private var at = 0
    @State private var states: [AskPageState] = []
    @State private var sent = false
    @FocusState private var otherFocused: Bool

    private var pages: [AskPage] { MultiAsk.pages(event) }

    var body: some View {
        let pages = pages
        let idx = min(at, pages.count - 1)
        let page = pages[idx]
        let st = states[safe: idx] ?? AskPageState()
        let last = idx == pages.count - 1
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(Markdown.inline(page.question)).font(.body.weight(.semibold)).foregroundStyle(Palette.ink)
                    .multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Button { go(-1) } label: { Image(systemName: "chevron.left").frame(width: 32, height: 32).contentShape(Rectangle()) }
                    .disabled(idx == 0).opacity(idx == 0 ? 0.3 : 1).accessibilityLabel(tr("Previous question"))
                Text(tr("{n} of {count}", ["n": idx + 1, "count": pages.count])).font(.caption.monospacedDigit()).foregroundStyle(Palette.inkMuted)
                Button { go(1) } label: { Image(systemName: "chevron.right").frame(width: 32, height: 32).contentShape(Rectangle()) }
                    .disabled(last).opacity(last ? 0.3 : 1).accessibilityLabel(tr("Next question"))
            }
            .foregroundStyle(Palette.ink)
            VStack(alignment: .leading, spacing: 6) {
                ForEach(Array(page.options.enumerated()), id: \.offset) { k, o in
                    row(page, st, k, label: o.label, description: o.description)
                }
                row(page, st, -1, label: tr("Other"), description: nil)
                if st.other != nil {
                    // Bound to this page's index, and one field per page: the keyboard commits its text once more when
                    // the field loses focus (Next), and that late write must not land on the next page as its Other.
                    TextField(tr("Write your own answer"), text: Binding(get: { states[safe: idx]?.other ?? "" }, set: { v in update(page: idx) { $0.other = v } }), axis: .vertical)
                        .id(idx)
                        .lineLimit(1...6)
                        .focused($otherFocused)
                        .padding(.horizontal, 10).padding(.vertical, 8)
                        .background(Palette.surface, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(Palette.line, lineWidth: 1))
                        .onAppear { otherFocused = true }
                }
            }
            HStack(spacing: 8) {
                Spacer()
                Button { next(skip: true) } label: {
                    CapsuleLabel(tr("Skip"))
                }
                .buttonStyle(PressableStyle())
                .disabled(sent)
                    .accessibilityHint(tr("Skip this question"))
                Button { next(skip: false) } label: {
                    CapsuleLabel(sent ? tr("Sent") : last ? tr("Submit") : tr("Next##step"), primary: true)
                }
                .buttonStyle(PressableStyle())
                .disabled(!MultiAsk.answered(st) || sent)
            }
        }
        .onAppear {
            guard states.count != pages.count else { return }
            // Goes on where it was: the picks, Other texts and the page stay as a draft of this card (CardDrafts).
            if let d = CardDrafts.load(event.id, "pages", as: PagesDraft.self), d.states.count == pages.count {
                states = d.states
                at = max(0, min(pages.count - 1, d.at))
            } else {
                states = pages.map { _ in AskPageState() }
            }
        }
        .onChange(of: states) { _, _ in keepDraft() }
        .onChange(of: at) { _, _ in keepDraft() }
    }

    private func keepDraft() {
        guard states.count == pages.count else { return }
        let touched = at > 0 || states.contains { $0.skipped || !$0.picked.isEmpty || $0.other != nil }
        CardDrafts.save(event.id, "pages", touched ? PagesDraft(at: at, states: states) : nil)
    }

    @ViewBuilder private func row(_ page: AskPage, _ st: AskPageState, _ k: Int, label: String, description: String?) -> some View {
        let on = k < 0 ? st.other != nil : st.picked.contains(k)
        let multi = page.multi == true
        Button { withAnimation(.snappy) { update { $0 = MultiAsk.pick(page, $0, k) } } } label: {
            HStack(alignment: .center, spacing: 10) {
                if multi { Checkbox(on: on, style: .title3) } else {
                    Image(systemName: on ? "largecircle.fill.circle" : "circle").font(.title3).foregroundStyle(on ? Palette.ink : Palette.inkFaint)
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(label).font(.subheadline.weight(.semibold)).multilineTextAlignment(.leading)
                        .lineLimit(nil).fixedSize(horizontal: false, vertical: true)
                    if let d = description, !d.isEmpty {
                        Text(d).font(.caption).opacity(0.72).multilineTextAlignment(.leading)
                            .lineLimit(nil).fixedSize(horizontal: false, vertical: true)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.horizontal, 12).padding(.vertical, 10)
            .foregroundStyle(Palette.ink)
            .background(Palette.surfaceHover, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(on ? Palette.ink : Palette.line, lineWidth: 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(PressableStyle())
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    /// Changes the shown page's state (from the newest state: two quick taps in a row both count).
    /// `page`: that page instead of the shown one (a text field's write that comes after the page changed).
    private func update(page: Int? = nil, _ f: (inout AskPageState) -> Void) {
        let n = pages.count
        if states.count != n { states = Array(repeating: AskPageState(), count: n) }
        let i = min(page ?? at, n - 1)
        // A late write of a field whose page no longer shows Other (or was skipped) changes nothing.
        if page != nil, page != at, states[i].other == nil { return }
        f(&states[i])
    }

    private func go(_ dir: Int) {
        otherFocused = false
        at = max(0, min(pages.count - 1, at + dir))
    }

    private func next(skip: Bool) {
        guard !sent else { return }
        if skip { update { $0 = AskPageState(skipped: true) } }
        if at < pages.count - 1 { go(1); return }
        sent = true
        otherFocused = false
        send(MultiAsk.text(pages, states))
    }
}
