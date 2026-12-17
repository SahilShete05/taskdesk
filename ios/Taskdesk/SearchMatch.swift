import Foundation

/// One search rule for every list in Taskdesk (docs/search.md), the port of web/search.ts: fold, terms, matches, score
/// and highlight. SearchMatchTests runs every case of web/search.cases.json, the same cases the web and Android run;
/// change the three together. Offsets are UTF-16 units, like the web's and Android's.
enum SearchMatch {
    /// The folded text as UTF-16 units and, for every unit, where its original character starts and ends (UTF-16).
    struct FoldMap {
        var text: [UInt16] = []
        var from: [Int] = []
        var to: [Int] = []
    }

    /// Letters that do not come apart under NFD, and the final sigma (web/search.ts SPECIAL).
    private static let special: [UInt32: String] = [
        0xDF: "ss", 0x1E9E: "ss", 0xE6: "ae", 0xC6: "ae", 0x153: "oe", 0x152: "oe", 0xF8: "o", 0xD8: "o", 0x142: "l", 0x141: "l",
        0x111: "d", 0x110: "d", 0xF0: "d", 0xD0: "d", 0xFE: "th", 0xDE: "th", 0x131: "i", 0x130: "i", 0x3C2: "\u{3C3}",
    ]

    /// The combining accents NFD splits off Latin, Greek and Cyrillic letters; only these are dropped.
    private static func isAccent(_ u: UInt32) -> Bool { u >= 0x300 && u <= 0x36F }

    /// Whitespace, the same list on every platform (web/search.ts isSpace).
    static func isSpace(_ u: UInt32) -> Bool {
        u == 0x20 || (0x09...0x0D).contains(u) || u == 0x85 || u == 0xA0 || u == 0x1680 || (0x2000...0x200A).contains(u)
            || u == 0x2028 || u == 0x2029 || u == 0x202F || u == 0x205F || u == 0x3000 || u == 0xFEFF
    }

    /// Quote marks that make a phrase: " and the ones a phone keyboard types (“ ” „).
    private static func isQuote(_ u: UInt16) -> Bool { u == 0x22 || u == 0x201C || u == 0x201D || u == 0x201E }

    private static func string(_ scalars: [Unicode.Scalar]) -> String {
        var v = String.UnicodeScalarView()
        v.append(contentsOf: scalars)
        return String(v)
    }

    /// One character (a code point) folded: accents off, special letters spelled out, lower case.
    private static func foldScalar(_ s: Unicode.Scalar) -> String {
        if let sp = special[s.value] { return sp }
        if isSpace(s.value) { return " " }
        let one = string([s])
        let d = Array(one.decomposedStringWithCanonicalMapping.unicodeScalars)
        let bare = d.filter { !isAccent($0.value) }
        let base = bare.count == d.count ? [s] : bare
        var out = ""
        for c in base {
            if let sp = special[c.value] { out += sp } else { out += string([c]).lowercased() }
        }
        return out
    }

    /// `fold` with the way back to the original (web/search.ts foldMap).
    static func foldMap(_ s: String, collapseSpaces: Bool = false) -> FoldMap {
        var m = FoldMap()
        var i = 0
        for sc in s.unicodeScalars {
            let end = i + sc.utf16.count
            let out = foldScalar(sc)
            if out.isEmpty {
                // A lone accent: it belongs to the letter before it.
                if let last = m.from.last {
                    var k = m.from.count - 1
                    while k >= 0 && m.from[k] == last {
                        m.to[k] = end
                        k -= 1
                    }
                }
            } else if collapseSpaces && out == " " && m.text.last == 0x20 {
                m.to[m.to.count - 1] = end
            } else {
                for u in out.utf16 {
                    m.text.append(u)
                    m.from.append(i)
                    m.to.append(end)
                }
            }
            i = end
        }
        return m
    }

    /// Case- and accent-insensitive form (web/search.ts fold).
    static func fold(_ s: String) -> String { String(decoding: foldMap(s).text, as: UTF16.self) }

    private static func units(_ s: String) -> [UInt16] { foldMap(s).text }

    /// The query's terms as folded UTF-16 units: split on spaces, a quoted phrase is one term.
    private static func termUnits(_ q: String) -> [[UInt16]] {
        let f = units(q)
        var out: [[UInt16]] = []
        var i = 0
        while i < f.count {
            let c = f[i]
            if c == 0x20 {
                i += 1
                continue
            }
            if isQuote(c) {
                var j = i + 1
                while j < f.count && !isQuote(f[j]) { j += 1 }
                let words = f[(i + 1)..<j].split(separator: 0x20).map { Array($0) }
                let phrase = Array(words.joined(separator: [0x20]))
                if !phrase.isEmpty { out.append(phrase) }
                i = j + 1
                continue
            }
            var j = i
            while j < f.count && f[j] != 0x20 && !isQuote(f[j]) { j += 1 }
            out.append(Array(f[i..<j]))
            i = j
        }
        return out
    }

    /// The query's terms, folded: split on whitespace; a "quoted phrase" (also “…” or „…“) is one term.
    static func terms(_ q: String) -> [String] { termUnits(q).map { String(decoding: $0, as: UTF16.self) } }

    /// Where `n` is in `h` from `start` on, or nil.
    private static func index(of n: [UInt16], in h: [UInt16], from start: Int = 0) -> Int? {
        if n.isEmpty || n.count > h.count { return nil }
        var i = max(0, start)
        while i + n.count <= h.count {
            var k = 0
            while k < n.count && h[i + k] == n[k] { k += 1 }
            if k == n.count { return i }
            i += 1
        }
        return nil
    }

    private static func has(_ h: [UInt16], _ n: [UInt16]) -> Bool { index(of: n, in: h) != nil }

    /// A letter or digit (one UTF-16 unit; half of a surrogate pair is neither).
    private static func isWordUnit(_ u: UInt16) -> Bool {
        guard let s = Unicode.Scalar(u) else { return false }
        switch s.properties.generalCategory {
        case .uppercaseLetter, .lowercaseLetter, .titlecaseLetter, .modifierLetter, .otherLetter, .decimalNumber: return true
        default: return false
        }
    }

    /// Whether `term` occurs in `text` where a word starts.
    private static func startsWord(_ text: [UInt16], _ term: [UInt16]) -> Bool {
        var at = index(of: term, in: text)
        while let i = at {
            if i == 0 || !isWordUnit(text[i - 1]) { return true }
            at = index(of: term, in: text, from: i + 1)
        }
        return false
    }

    /// Whether every term of `q` is in at least one of the fields, in any order. An empty query matches everything.
    static func matches(_ fields: [String?], _ q: String) -> Bool {
        let t = termUnits(q)
        if t.isEmpty { return true }
        let fs = fields.map { foldMap($0 ?? "", collapseSpaces: true).text }
        return t.allSatisfy { w in fs.contains { has($0, w) } }
    }

    static func matches(_ field: String, _ q: String) -> Bool { matches([field], q) }

    /// How well a row matches, lower is better; nil when it does not (web/search.ts score): 0 the first field is the
    /// query, 1 it starts with it, 2 every term starts a word of the first field, 3 every term is in the first field,
    /// 4 every term starts a word of some field, 5 found anywhere. An empty query scores 0.
    static func score(_ fields: [String?], _ q: String) -> Int? {
        let t = termUnits(q)
        if t.isEmpty { return 0 }
        let fs = fields.map { foldMap($0 ?? "", collapseSpaces: true).text }
        if !t.allSatisfy({ w in fs.contains { has($0, w) } }) { return nil }
        let first = fs.first ?? []
        let whole = Array(t.joined(separator: [0x20]))
        let flat = Array(first.split(separator: 0x20).map { Array($0) }.joined(separator: [0x20]))
        if flat == whole { return 0 }
        if flat.count >= whole.count && Array(flat[0..<whole.count]) == whole { return 1 }
        if t.allSatisfy({ startsWord(first, $0) }) { return 2 }
        if t.allSatisfy({ has(first, $0) }) { return 3 }
        if t.allSatisfy({ w in fs.contains { startsWord($0, w) } }) { return 4 }
        return 5
    }

    static func score(_ field: String, _ q: String) -> Int? { score([field], q) }

    /// Where the terms of `q` are in `text`: merged ranges of UTF-16 offsets in the original text, in order.
    static func highlight(_ text: String, _ q: String) -> [Range<Int>] {
        let t = termUnits(q)
        if t.isEmpty || text.isEmpty { return [] }
        let m = foldMap(text, collapseSpaces: true)
        var found: [Range<Int>] = []
        for w in t {
            var at = index(of: w, in: m.text)
            while let i = at {
                found.append(m.from[i]..<m.to[i + w.count - 1])
                at = index(of: w, in: m.text, from: i + w.count)
            }
        }
        found.sort { $0.lowerBound != $1.lowerBound ? $0.lowerBound < $1.lowerBound : $0.upperBound < $1.upperBound }
        var out: [Range<Int>] = []
        for r in found {
            if let last = out.last, r.lowerBound <= last.upperBound {
                out[out.count - 1] = last.lowerBound..<max(last.upperBound, r.upperBound)
            } else {
                out.append(r)
            }
        }
        return out
    }

    /// The rows that match, in their own order (chats, to-dos, the archive).
    static func filter<T>(_ items: [T], _ q: String, fields: (T) -> [String?]) -> [T] {
        if termUnits(q).isEmpty { return items }
        return items.filter { matches(fields($0), q) }
    }

    /// The rows that match, best first; equal scores keep their order (pickers).
    static func rank<T>(_ items: [T], _ q: String, fields: (T) -> [String?]) -> [T] {
        if termUnits(q).isEmpty { return items }
        var scored: [(item: T, score: Int, at: Int)] = []
        for (i, it) in items.enumerated() {
            if let s = score(fields(it), q) { scored.append((it, s, i)) }
        }
        return scored.sorted { $0.score != $1.score ? $0.score < $1.score : $0.at < $1.at }.map { $0.item }
    }
}
