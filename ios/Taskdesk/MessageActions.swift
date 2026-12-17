import AVFoundation
import NaturalLanguage
import SwiftUI

// MARK: - Emoji reactions (web/reactions.ts)

/// Emoji reactions on chat messages: quick picks, optimistic toggles, and chip grouping.
enum Reactions {
    /// The quick picks shown in the reaction menu (web/reactions.ts QUICK_EMOJI).
    static let quickEmoji = ["👍", "❤️", "😂", "🎉", "👀", "🙏", "✅"]

    struct Pending: Equatable {
        var emoji: String
        var on: Bool
    }

    struct Chip: Equatable, Identifiable {
        var emoji: String
        var count: Int
        var mine: Bool
        var agent: Bool
        var id: String { emoji }
    }

    /// Toggles one reactor's emoji: `on` adds it once, `false` removes it (web/reactions.ts toggleReaction).
    static func toggle(_ list: [ChatEvent.Reaction]?, emoji: String, by: String = "person", who: String? = nil, on: Bool, at: Double = 0) -> [ChatEvent.Reaction] {
        let rest = (list ?? []).filter { !($0.emoji == emoji && $0.by == by && ($0.who ?? "") == (who ?? "")) }
        return on ? rest + [ChatEvent.Reaction(emoji: emoji, by: by, who: who, at: at)] : rest
    }

    /// Applies optimistic local toggles on top of the server's reaction list.
    static func applying(_ list: [ChatEvent.Reaction]?, pending: [Pending], who: String?) -> [ChatEvent.Reaction] {
        var cur = list ?? []
        for (i, p) in pending.enumerated() {
            cur = toggle(cur, emoji: p.emoji, by: "person", who: who, on: p.on, at: Double(i))
        }
        return cur
    }

    /// One chip per emoji in order first used, with count and whether I or the agent reacted (web/reactions.ts reactionChips).
    static func chips(_ list: [ChatEvent.Reaction]?, me: String?) -> [Chip] {
        var out: [Chip] = []
        for r in list ?? [] {
            if let i = out.firstIndex(where: { $0.emoji == r.emoji }) {
                out[i].count += 1
                if r.by == "agent" { out[i].agent = true }
                else if me == nil || r.who == nil || r.who == me { out[i].mine = true }
            } else {
                let agent = r.by == "agent"
                let mine = !agent && (me == nil || r.who == nil || r.who == me)
                out.append(Chip(emoji: r.emoji, count: 1, mine: mine, agent: agent))
            }
        }
        return out
    }
}

/// Reaction chips under a message: tap to toggle your reaction, plus a quick-pick smiley menu.
struct ReactionChips: View {
    let chips: [Reactions.Chip]
    var canReact: Bool
    var onToggle: (String, Bool) -> Void

    var body: some View {
        if !chips.isEmpty {
            HStack(spacing: 5) {
                ForEach(chips) { c in
                    Button {
                        guard canReact else { return }
                        Haptics.light()
                        onToggle(c.emoji, !c.mine)
                    } label: {
                        HStack(spacing: 4) {
                            Text(c.emoji).font(.footnote)
                            Text("\(c.count)").font(.caption.monospacedDigit())
                        }
                        .padding(.horizontal, 9).frame(height: 26)
                        .foregroundStyle(c.mine ? Palette.ink : Palette.inkMuted)
                        .background(Palette.surfaceHover, in: Capsule())
                        .overlay(Capsule().strokeBorder(c.mine ? Palette.inkFaint : Color.clear, lineWidth: 1))
                    }
                    .buttonStyle(.plain)
                    .disabled(!canReact)
                    .accessibilityLabel(tr("React with {emoji}", ["emoji": c.emoji]))
                }
                if canReact {
                    Menu {
                        ForEach(Reactions.quickEmoji, id: \.self) { emoji in
                            let on = chips.contains { $0.emoji == emoji && $0.mine }
                            Button {
                                Haptics.light()
                                onToggle(emoji, !on)
                            } label: {
                                if on {
                                    Label(emoji, systemImage: "checkmark")
                                } else {
                                    Text(emoji)
                                }
                            }
                        }
                    } label: {
                        Image(systemName: "face.smiling")
                            .font(.caption)
                            .foregroundStyle(Palette.inkFaint)
                            .frame(width: 26, height: 26)
                            .background(Palette.surfaceHover, in: Circle())
                    }
                    .accessibilityLabel(tr("Add a reaction"))
                }
            }
        }
    }
}

// MARK: - Agent citations & message replies (web/cite.ts)

/// Agent references at the top of an assistant message (`[On: …]` and `[Replying to …]\n> …`) and reverse reply links.
enum Cites {
    struct Split: Equatable {
        var on: String?
        var quote: Quote?
        var body: String
    }

    struct Resolved: Equatable {
        var on: String?
        var quote: Quote?
        var sourceId: String?
        var body: String
    }

    private static let onHead = try! NSRegularExpression(pattern: #"^\[On: ([^\]\n]{1,80})\]\n+"#)
    private static let replyHead = try! NSRegularExpression(pattern: #"^\[Replying to [^\]\n]*\]\n(?:>[^\n]*\n?)+"#)
    private static let stripMarks = try! NSRegularExpression(pattern: #"[*_`>#]"#)
    private static let spaces = try! NSRegularExpression(pattern: #"\s+"#)
    private static let trailingEllipsis = try! NSRegularExpression(pattern: #"\s*…\z"#)

    private static func replace(_ re: NSRegularExpression, in s: String, with t: String) -> String {
        re.stringByReplacingMatches(in: s, range: NSRange(location: 0, length: (s as NSString).length), withTemplate: t)
    }

    /// An agent message's work-item label, its quote and the rest (web/cite.ts splitCite).
    static func split(_ text: String) -> Split {
        let ns = text as NSString
        var on: String? = nil
        var rest = text
        if let m = onHead.firstMatch(in: text, range: NSRange(location: 0, length: ns.length)) {
            on = ns.substring(with: m.range(at: 1)).trimmingCharacters(in: .whitespacesAndNewlines)
            rest = ns.substring(from: m.range.location + m.range.length)
        }
        let q = Quotes.split(rest)
        let body = q.quote != nil ? String(q.body.drop { $0.isWhitespace }) : rest
        return Split(on: on, quote: q.quote, body: body)
    }

    static func normText(_ s: String) -> String {
        let noHead = replace(replyHead, in: s, with: "")
        let noMarks = replace(stripMarks, in: noHead, with: "")
        return replace(spaces, in: noMarks, with: " ").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    }

    /// The newest person message before `before` whose normalised text contains the quote's first words (web/cite.ts citedEvent).
    static func citedEvent(_ events: [ChatEvent], quote: Quote, before: Int? = nil) -> ChatEvent? {
        let stripped = replace(trailingEllipsis, in: quote.excerpt, with: "")
        let key = String(normText(stripped).prefix(60))
        guard key.count >= 3 else { return nil }
        let limit = min(before ?? events.count, events.count)
        guard limit > 0 else { return nil }
        for i in stride(from: limit - 1, through: 0, by: -1) {
            let e = events[i]
            guard e.kind == "user", e.by == nil || e.by == "person" || e.by == "coordinator" else { continue }
            if normText(e.text ?? "").contains(key) { return e }
        }
        return nil
    }

    /// For each person message the agent cites: the agent messages that cite it, in order (web/cite.ts repliesTo).
    static func repliesTo(_ events: [ChatEvent]) -> [String: [String]] {
        var out: [String: [String]] = [:]
        for (i, e) in events.enumerated() {
            guard e.kind == "assistant", let text = e.text, !text.isEmpty else { continue }
            guard let quote = split(text).quote else { continue }
            if let src = citedEvent(events, quote: quote, before: i) {
                out[src.id, default: []].append(e.id)
            }
        }
        return out
    }

    /// Precomputes every assistant message's citation metadata for fast, equatable rendering.
    static func resolveAll(_ events: [ChatEvent], me: String?, nameOf: (String) -> String) -> [String: Resolved] {
        var out: [String: Resolved] = [:]
        for (i, e) in events.enumerated() {
            guard e.kind == "assistant", let text = e.text, !text.isEmpty else { continue }
            let s = split(text)
            guard s.on != nil || s.quote != nil else { continue }
            let src = s.quote.flatMap { citedEvent(events, quote: $0, before: i) }
            var shown = s.quote
            if let src, var q = shown {
                let mine = src.kind == "user" && (src.person == nil || src.person == me)
                q.who = mine ? "my message" : "\(nameOf(src.person ?? ""))'s message"
                shown = q
            }
            out[e.id] = Resolved(on: s.on, quote: shown, sourceId: src?.id, body: s.body)
        }
        return out
    }
}

/// Above an assistant message (web/Chat.tsx AgentCites): the part of the task it is about, and the person message it answers.
struct AgentCites: View {
    let cite: Cites.Resolved
    var onJump: (String) -> Void

    var body: some View {
        if cite.on != nil || cite.quote != nil {
            VStack(alignment: .leading, spacing: 4) {
                if let on = cite.on, !on.isEmpty {
                    HStack(spacing: 5) {
                        Image(systemName: "arrow.turn.down.right")
                            .font(.caption2)
                            .foregroundStyle(Palette.inkFaint)
                        Text(on)
                            .font(.caption.weight(.medium))
                            .foregroundStyle(Palette.inkMuted)
                            .lineLimit(1)
                    }
                    .padding(.horizontal, 8).padding(.vertical, 3)
                    .background(Palette.surfaceHover, in: Capsule())
                }
                if let quote = cite.quote {
                    QuoteBlock(quote: quote, onTap: cite.sourceId.map { id in { onJump(id) } })
                }
            }
        }
    }
}

// MARK: - Read aloud (AVSpeechSynthesizer)

enum MessageSpeech {
    private static let fenced = try! NSRegularExpression(pattern: #"```[\s\S]*?```"#)
    private static let links = try! NSRegularExpression(pattern: #"\[([^\]]*)\]\([^)]*\)"#)
    private static let marks = try! NSRegularExpression(pattern: #"[`*_#>|~]"#)
    private static let spaces = try! NSRegularExpression(pattern: #"\s+"#)

    /// Markdown as plain words to speak: code blocks and link URLs drop out, marks go (web/Chat.tsx speakable).
    static func speakable(_ md: String) -> String {
        var s = Cites.split(md).body
        s = fenced.stringByReplacingMatches(in: s, range: NSRange(location: 0, length: (s as NSString).length), withTemplate: " ")
        s = links.stringByReplacingMatches(in: s, range: NSRange(location: 0, length: (s as NSString).length), withTemplate: "$1")
        s = marks.stringByReplacingMatches(in: s, range: NSRange(location: 0, length: (s as NSString).length), withTemplate: "")
        s = spaces.stringByReplacingMatches(in: s, range: NSRange(location: 0, length: (s as NSString).length), withTemplate: " ")
        return s.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

/// Reads one message aloud at a time with the system voice; toggling the same message stops it.
@MainActor
final class MessageSpeaker: NSObject, ObservableObject, AVSpeechSynthesizerDelegate {
    @Published private(set) var speakingId: String?
    private let synth = AVSpeechSynthesizer()

    override init() {
        super.init()
        synth.delegate = self
    }

    func toggle(id: String, text: String) {
        if speakingId == id {
            stop()
            return
        }
        stop()
        let clean = MessageSpeech.speakable(text)
        guard !clean.isEmpty else { return }
        let u = AVSpeechUtterance(string: clean)
        let recognizer = NLLanguageRecognizer()
        recognizer.processString(clean)
        let lang = recognizer.dominantLanguage?.rawValue ?? L10n.shared.locale.identifier
        u.voice = AVSpeechSynthesisVoice(language: lang) ?? AVSpeechSynthesisVoice(language: L10n.shared.locale.identifier)
        MediaAudio.shared.begin(.speech)
        speakingId = id
        synth.speak(u)
    }

    func stop() {
        if synth.isSpeaking || synth.isPaused { synth.stopSpeaking(at: .immediate) }
        if speakingId != nil {
            speakingId = nil
            MediaAudio.shared.end(.speech)
        }
    }

    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        Task { @MainActor in
            if !self.synth.isSpeaking {
                self.speakingId = nil
                MediaAudio.shared.end(.speech)
            }
        }
    }

    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
        Task { @MainActor in
            if !self.synth.isSpeaking {
                self.speakingId = nil
                MediaAudio.shared.end(.speech)
            }
        }
    }
}

// MARK: - Chat link picker (web/LinkPicker.tsx)

enum ChatLinks {
    struct Item: Identifiable, Equatable {
        var label: String
        var url: String
        var host: String
        var id: String { url }
    }

    private static let linkRe = try! NSRegularExpression(pattern: #"\[([^\]]+)\]\((https?://[^)\s]+)\)|(https?://[^\s)<>"'`]+)"#)
    private static let trailingPunct = try! NSRegularExpression(pattern: #"[.,;:]+\z"#)

    /// Links the agent offered (newest card first), then web links from the agent's recent messages (web/LinkPicker.tsx taskLinks).
    static func extract(_ events: [ChatEvent]) -> [Item] {
        var seen = Set<String>()
        var out: [Item] = []
        func add(label: String, url: String) {
            guard !url.isEmpty, seen.insert(url).inserted else { return }
            let cleanLabel = label.trimmingCharacters(in: .whitespacesAndNewlines)
            let stripped = url.replacingOccurrences(of: #"^https?://"#, with: "", options: .regularExpression)
            let host = stripped.split(separator: "/", maxSplits: 1).first.map(String.init) ?? stripped
            out.append(Item(label: cleanLabel.isEmpty ? String(stripped.prefix(60)) : cleanLabel, url: url, host: host))
        }
        for ev in events.reversed() where ev.kind == "ask" || ev.kind == "done" {
            for l in ev.links ?? [] {
                add(label: l.label, url: l.url)
            }
        }
        for ev in events.suffix(40).reversed() {
            let text: String
            switch ev.kind {
            case "assistant": text = ev.text ?? ""
            case "ask": text = (ev.question ?? "") + "\n" + (ev.context ?? "")
            case "done": text = ev.summary ?? ""
            default: continue
            }
            let ns = text as NSString
            for m in linkRe.matches(in: text, range: NSRange(location: 0, length: ns.length)) {
                let rawUrl = m.range(at: 2).location != NSNotFound ? ns.substring(with: m.range(at: 2)) : ns.substring(with: m.range(at: 3))
                let url = trailingPunct.stringByReplacingMatches(in: rawUrl, range: NSRange(location: 0, length: (rawUrl as NSString).length), withTemplate: "")
                let label = m.range(at: 1).location != NSNotFound ? ns.substring(with: m.range(at: 1)) : ""
                add(label: label, url: url)
            }
        }
        return out
    }
}

/// Sheet listing every link of the chat; tapping a row opens it through the chat's link handler.
struct LinkPickerSheet: View {
    let links: [ChatLinks.Item]
    let onOpen: (String) -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Group {
                if links.isEmpty {
                    ContentUnavailableView(tr("Links"), systemImage: "link", description: Text(tr("This chat has no links yet.")))
                } else {
                    List(links) { item in
                        Button {
                            dismiss()
                            onOpen(item.url)
                        } label: {
                            HStack(spacing: 10) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(item.label).font(.subheadline.weight(.medium)).foregroundStyle(Palette.ink).lineLimit(2)
                                    Text(item.host).font(.caption).foregroundStyle(Palette.inkFaint).lineLimit(1)
                                }
                                Spacer(minLength: 8)
                                Image(systemName: "arrow.up.right").font(.caption.weight(.semibold)).foregroundStyle(Palette.inkFaint)
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                    .listStyle(.plain)
                }
            }
            .navigationTitle(tr("Links"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(tr("Close")) { dismiss() }
                }
            }
        }
    }
}

// MARK: - Edit queued message & tool input JSON

enum QueuedEdit {
    /// Extracts the plain text and optional quote from a queued message to put back into the reply box.
    static func restore(_ raw: String, events: [ChatEvent], eventId: String) -> (text: String, quote: QuoteDrafts.Saved?) {
        let whole = Attachments.split(raw)
        let picked = PickedBlock.split(whole.body)
        let split = Quotes.split(picked.body)
        let body = (split.quote != nil ? split.body.trimmingCharacters(in: .whitespacesAndNewlines) : picked.body.trimmingCharacters(in: .whitespacesAndNewlines))
        let saved: QuoteDrafts.Saved? = split.quote.map { q in
            let src = Quotes.source(events.filter { $0.kind == "user" || $0.kind == "assistant" }, q, reply: eventId)
            return QuoteDrafts.Saved(quote: q, eventId: src?.id ?? "")
        }
        return (body, saved)
    }
}

enum ToolInputJson {
    /// Fallback JSON built from slim tool fields when the server's `/events/:id/input` is unavailable (offline / demo).
    static func fallback(_ e: ChatEvent) -> String {
        if let args = e.args, !args.isEmpty { return args }
        var obj: [String: Any] = [:]
        if let cmd = e.cmd, !cmd.isEmpty { obj["command"] = cmd }
        for row in e.kv ?? [] where (row.d ?? 0) == 0 {
            if obj[row.k] == nil { obj[row.k] = ToolSteps.rowText(row) }
        }
        if let data = try? JSONSerialization.data(withJSONObject: obj, options: [.prettyPrinted, .sortedKeys]),
           let str = String(data: data, encoding: .utf8) {
            return str
        }
        return "{}"
    }
}
