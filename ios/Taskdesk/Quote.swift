import SwiftUI

/// A quoted earlier message: whose ("the agent's message", "my message", "Alice's message") and its first lines.
struct Quote: Codable, Equatable {
    var who: String
    var excerpt: String

    /// The name above the quote block: "Agent", "You" or the person's name (web QuoteBlock).
    var label: String {
        switch who {
        case "the agent's message": return "Agent"
        case "my message": return "You"
        default: return who.hasSuffix("'s message") ? String(who.dropLast("'s message".count)) : who
        }
    }
}

/// Reply to one earlier message, like WhatsApp's reply: web/quote.ts written again here (and in the Android app's
/// Quote.kt). The quote is part of the message's text:
///
///     [Replying to the agent's message]
///     > first line of that message
///
///     The person's own text
///
/// Every case of web/quote.cases.json runs in QuoteTests. Change them together.
enum Quotes {
    static let lines = 4
    static let chars = 280

    // `\z`: the end of the text only (JavaScript's `$` without the m flag), never before a last line break.
    private static let head = try! NSRegularExpression(pattern: #"^\[Replying to ([^\]\n]{1,80})\]\n((?:>[^\n]*(?:\n|\z))+)\n?"#)
    private static let spaces = try! NSRegularExpression(pattern: #"\s+"#)
    private static let lastWord = try! NSRegularExpression(pattern: #"\s+\S*\z"#)

    private static func replace(_ re: NSRegularExpression, in s: String, with t: String) -> String {
        re.stringByReplacingMatches(in: s, range: NSRange(location: 0, length: (s as NSString).length), withTemplate: t)
    }

    // Elements picked in the local browser (web picker.ts PICKED_HEAD): never part of a quote. The old wording ("in the
    // preview") stays readable: messages sent before the rename carry it.
    private static let picked = ["\nElements picked in the local browser (", "\nElements picked in the preview ("]

    /// The person's text without the quote it starts with and without the attached files' list.
    private static func ownText(_ text: String) -> String {
        var body = withoutFiles(text)
        if let p = picked.compactMap({ body.range(of: $0)?.lowerBound }).min() { body = String(body[..<p]) }
        return split(body).body.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// The text without the attached files' list (its header and "- path" lines); a voice message's transcript comes after it.
    private static func withoutFiles(_ text: String) -> String {
        guard let r = text.range(of: Attachments.marker) else { return text }
        let rest = text[r.upperBound...].components(separatedBy: "\n")
        var n = 1
        while n < rest.count && rest[n].hasPrefix("- ") { n += 1 }
        return String(text[..<r.lowerBound]) + rest.dropFirst(n).joined(separator: "\n")
    }

    /// The short quote of a message's text: its first lines, without code fences, the file list or an older quote.
    static func excerpt(_ text: String) -> String {
        let all = ownText(text).components(separatedBy: "\n")
            .map { replace(spaces, in: $0, with: " ").trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty && !$0.hasPrefix("```") }
        var out = all.prefix(lines).joined(separator: "\n")
        var cut = all.count > lines
        // Counted in UTF-16 units, as the web counts.
        if (out as NSString).length > chars {
            out = replace(lastWord, in: (out as NSString).substring(to: chars), with: "")
            cut = true
        }
        return cut ? trimEnd(out) + " …" : out
    }

    private static func trimEnd(_ s: String) -> String {
        var t = Substring(s)
        while let c = t.last, c.isWhitespace { t = t.dropLast() }
        return String(t)
    }

    /// The message to send: the quote first, then the person's text (the file list comes after).
    static func with(_ text: String, _ quote: Quote?) -> String {
        guard let quote, !quote.excerpt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return text }
        let quoted = quote.excerpt.components(separatedBy: "\n").map { trimEnd("> " + $0) }.joined(separator: "\n")
        return "[Replying to \(quote.who)]\n\(quoted)\n\n\(text)"
    }

    /// A message's quote and the rest of its text; `quote` is nil when it answers no earlier message.
    static func split(_ text: String) -> (quote: Quote?, body: String) {
        let ns = text as NSString
        guard let m = head.firstMatch(in: text, range: NSRange(location: 0, length: ns.length)) else { return (nil, text) }
        var lines = ns.substring(with: m.range(at: 2))
        if lines.hasSuffix("\n") { lines.removeLast() }
        let excerpt = lines.components(separatedBy: "\n")
            .map { l -> String in
                guard l.hasPrefix(">") else { return l }
                let r = l.dropFirst()
                return String(r.hasPrefix(" ") ? r.dropFirst() : r)
            }
            .joined(separator: "\n")
        return (Quote(who: ns.substring(with: m.range(at: 1)), excerpt: excerpt), ns.substring(from: m.range.location + m.range.length))
    }

    /// Whose message, in the words the agent reads. `me`: the person who replies.
    static func who(kind: String, by: String?, person: String?, me: String?, nameOf: (String) -> String = { $0 }) -> String {
        if kind != "user" { return "the agent's message" }
        if by == "coordinator" { return "the coordinator's message" }
        guard let person, person != me else { return "my message" }
        return "\(nameOf(person))'s message"
    }

    /// The newest of `events` whose excerpt is this quote's: where a tap on a quote goes. `reply`: the id of the message
    /// that carries the quote. A reply quotes only what came before it, so the search stops at the reply: a later message
    /// with the same words, or the reply itself, is never its source. A reply not in `events` (not sent yet) comes after
    /// all of them (web sourceOf).
    static func source(_ events: [ChatEvent], _ quote: Quote, reply: String? = nil) -> ChatEvent? {
        let end = reply.flatMap { r in events.firstIndex { $0.id == r } } ?? events.count
        return events[..<end].last { excerpt($0.text ?? "") == quote.excerpt }
    }
}

/// The reply box's quote, saved per task next to the draft (Drafts), so it stays when you leave the task or the app.
enum QuoteDrafts {
    struct Saved: Codable, Equatable { var quote: Quote; var eventId: String }
    private static func key(_ taskId: String) -> String { "quote.\(taskId)" }
    static func get(_ taskId: String) -> Saved? {
        UserDefaults.standard.data(forKey: key(taskId)).flatMap { try? JSONDecoder().decode(Saved.self, from: $0) }
    }
    static func set(_ taskId: String, _ saved: Saved?) {
        if let saved, let d = try? JSONEncoder().encode(saved) { UserDefaults.standard.set(d, forKey: key(taskId)) } else { UserDefaults.standard.removeObject(forKey: key(taskId)) }
    }
}

/// A quoted earlier message (web QuoteBlock): a bar on the left, whose ("Agent", "You", a name) and up to 3 lines. A tap
/// shows the quoted message; in the reply box an × removes the quote.
struct QuoteBlock: View {
    let quote: Quote
    var onTap: (() -> Void)? = nil
    var onRemove: (() -> Void)? = nil

    /// `quote.label` in the app's language ("Agent", "You"; a name stays as it is).
    private var shownLabel: String { quote.who == "the agent's message" || quote.who == "my message" ? tr(quote.label) : quote.label }

    var body: some View {
        HStack(alignment: .center, spacing: 0) {
            let main = HStack(spacing: 8) {
                RoundedRectangle(cornerRadius: 1.5).fill(Palette.inkFaint).frame(width: 3)
                VStack(alignment: .leading, spacing: 1) {
                    Text(shownLabel).font(.caption.weight(.semibold)).foregroundStyle(Palette.inkMuted).lineLimit(1)
                    Text(quote.excerpt).font(.caption).foregroundStyle(Palette.inkMuted).lineLimit(3).multilineTextAlignment(.leading)
                }
                .padding(.vertical, 5)
                if onRemove != nil { Spacer(minLength: 0) }
            }
            .fixedSize(horizontal: false, vertical: true)
            .contentShape(Rectangle())
            if let onTap {
                Button(action: onTap) { main }.buttonStyle(.plain)
                    .accessibilityLabel(tr("Reply to {who}: {text}", ["who": shownLabel, "text": quote.excerpt]))
                    .accessibilityHint(tr("Shows this message"))
            } else {
                main
            }
            if let onRemove {
                Button(action: onRemove) { Image(systemName: "xmark") }
                .buttonStyle(IconButtonStyle())
                .accessibilityLabel(tr("Remove the quote"))
            }
        }
        .padding(.leading, 6).padding(.trailing, onRemove == nil ? 10 : 2)
        .background(Palette.surfaceStrong.opacity(0.55), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
    }
}
