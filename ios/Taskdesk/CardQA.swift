import SwiftUI

// Questions on a card (server/cardqa.ts; docs/cards.md "Questions on a card"): under an option of a question card, a
// next step of a done card or an option of a decision stack's card (or the whole stack card) the person's questions
// and the agent's answers, and the small field to ask one. "?" next to an option opens the field; return sends (empty:
// "Explain this option"). Nothing is picked; the card keeps its buttons. The web's CardQA.tsx is the same.

/// A question on a card and the agent's answer. `option`: the index of the option (or next step) it is about; nil: the
/// whole card. `a` nil: the agent has not answered yet.
struct CardQuestion: Codable, Equatable, Identifiable {
    var id: String
    var q: String
    var option: Int?
    var by: String?
    var at: Double
    var a: String?
    var aAt: Double?
    var media: [String]?
    var fromChat: Bool?

    /// Still without an answer (web: `!q.a`).
    var open: Bool { (a ?? "").isEmpty }
}

/// The person's message that asked it (a user event's `cardQ`): the card event, on a stack the card, and the question.
struct CardQRef: Codable, Equatable {
    var card: String
    var stackCard: String?
    var q: String
}

enum CardQA {
    /// The questions of one option (`option` a number), or of the whole card (`option` nil: questions without one).
    static func questions(_ qa: [CardQuestion]?, option: Int?) -> [CardQuestion] {
        (qa ?? []).filter { $0.option == option }
    }

    static func hasOpen(_ qa: [CardQuestion]?) -> Bool { (qa ?? []).contains(where: \.open) }
}

/// The questions and answers under an option or a card: a quiet indented thread, "You …" and the answer, or "The agent
/// answers…" with a pulsing dot while it has none.
struct QuestionThread: View {
    let qa: [CardQuestion]?
    let option: Int?

    var body: some View {
        let list = CardQA.questions(qa, option: option)
        if !list.isEmpty {
            VStack(alignment: .leading, spacing: 10) {
                ForEach(list) { q in
                    VStack(alignment: .leading, spacing: 4) {
                        (Text(tr("You")).fontWeight(.semibold) + Text(" " + q.q))
                            .font(.caption).foregroundStyle(Palette.inkMuted)
                            .fixedSize(horizontal: false, vertical: true)
                        if let a = q.a, !a.isEmpty {
                            Markdown(text: a).font(.callout).foregroundStyle(Palette.ink)
                            if let m = q.media, !m.isEmpty { MediaList(paths: m) }
                        } else {
                            HStack(spacing: 6) {
                                PulseDot()
                                Text(tr("The agent answers…")).font(.caption).foregroundStyle(Palette.inkFaint)
                            }
                            .accessibilityElement(children: .combine)
                        }
                    }
                }
            }
            .padding(.leading, 10)
            .overlay(alignment: .leading) { Rectangle().fill(Palette.line).frame(width: 2) }
            .padding(.horizontal, 12).padding(.vertical, 8)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .contain)
            .accessibilityLabel(tr("Questions on this card"))
        }
    }
}

/// A small dot that pulses while the agent writes its answer.
private struct PulseDot: View {
    @State private var on = false
    var body: some View {
        Dot(tone: .info, size: .sm)
            .opacity(on ? 1 : 0.3)
            .onAppear { withAnimation(.easeInOut(duration: 0.8).repeatForever(autoreverses: true)) { on = true } }
    }
}

/// The field to ask a question on an option or a card: return or Send sends (empty text: the default "Explain" question
/// when `emptyOk`), × closes.
struct AskField: View {
    var placeholder: String? = nil
    var emptyOk = true
    let onSend: (String) -> Void
    let onClose: () -> Void
    @State private var text = ""
    @FocusState private var focused: Bool

    private var trimmed: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var ready: Bool { emptyOk || !trimmed.isEmpty }

    var body: some View {
        HStack(spacing: 6) {
            TextField(placeholder ?? tr("Your question on this option. Empty asks for an explanation"), text: $text)
                .font(.callout)
                .focused($focused)
                .submitLabel(.send)
                .onSubmit(send)
                .padding(.horizontal, 10).padding(.vertical, 8)
                .background(Palette.surface, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(focused ? Palette.inkFaint : Palette.line, lineWidth: focused ? 1 : 0.5))
            Button(action: send) {
                Image(systemName: "paperplane.fill").font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(ready ? Palette.ink : Palette.inkFaint)
                    .frame(minWidth: 36, minHeight: 36).contentShape(Rectangle())
            }
            .buttonStyle(PressableStyle())
            .disabled(!ready)
            .accessibilityLabel(tr("Send"))
            Button(action: onClose) {
                Image(systemName: "xmark").font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(Palette.inkFaint)
                    .frame(minWidth: 36, minHeight: 36).contentShape(Rectangle())
            }
            .buttonStyle(PressableStyle())
            .accessibilityLabel(tr("Close"))
        }
        .padding(.horizontal, 12).padding(.vertical, 6)
        .task { focused = true }
    }

    private func send() {
        guard ready else { return }
        onSend(trimmed)
        text = ""
        onClose()
    }
}
