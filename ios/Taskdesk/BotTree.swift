import Foundation

/// The Bots tab's folder tree, the same as the desktop's Bots view (web/BotFolders.tsx): a Bot's project is
/// `bot.company` (trimmed; the Personal Assistant and "Personal" Bots in Personal, first), its subfolders `bot.unit`
/// split on "/" (up to 3 levels). Projects come Personal first, then A-Z, then the Bots of no project (a folder with
/// an empty name, shown as "No project"). In a folder its own Bots come first, then its subfolders A-Z. While no Bot
/// has a project, there is no project folder (only the units' folders, if any). Pure: the rows to draw.
enum BotTree {
    struct Row: Identifiable, Equatable {
        enum Kind: Equatable {
            /// A folder: its name ("" for No project), the folder's path (the key that folds it), how many Bots are in it
            /// and below it, and whether it is folded.
            case folder(name: String, path: String, count: Int, folded: Bool)
            case bot(BotStats)
        }
        let id: String
        /// How deep it sits (0: a project, or a Bot in no folder).
        let depth: Int
        let kind: Kind
    }

    static let personal = "Personal"
    /// The path of the No project folder (a project's path is its name, so it never clashes with one).
    static let noProjectPath = "\tnone"

    /// The project a Bot belongs to ("" for none).
    static func project(_ b: BotStats) -> String {
        if b.isFixed { return personal }
        let c = (b.bot.company ?? "").trimmingCharacters(in: .whitespaces)
        return c.lowercased() == personal.lowercased() ? personal : c
    }

    /// The Bot's subfolders inside its project, from `bot.unit` ("Engineering / Platform"), at most 3.
    static func units(_ b: BotStats) -> [String] {
        let parts = (b.bot.unit ?? "").split(separator: "/").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        return Array(parts.prefix(3))
    }

    static func splitPath(_ path: String) -> (project: String, units: [String]) {
        let parts = path.components(separatedBy: " / ").map { $0.trimmingCharacters(in: .whitespaces) }
        guard let first = parts.first else { return ("", []) }
        if first == noProjectPath || first.isEmpty {
            return ("", Array(parts.dropFirst().filter { !$0.isEmpty }.prefix(3)))
        }
        let proj = first.lowercased() == personal.lowercased() ? personal : first
        return (proj, Array(parts.dropFirst().filter { !$0.isEmpty }.prefix(3)))
    }

    private static func ordered(_ names: [String]) -> [String] {
        var seen: [String: String] = [:]
        for n in names where !n.isEmpty {
            let k = n.lowercased()
            if seen[k] == nil { seen[k] = n }
        }
        return seen.values.sorted { a, b in
            if a == personal { return b != personal }
            if b == personal { return false }
            return a.localizedCaseInsensitiveCompare(b) == .orderedAscending
        }
    }

    /// True while no Bot or empty folder has a project: the tree renders without a top project level.
    static func isFlat(_ bots: [BotStats], empty: [String] = []) -> Bool {
        let parsedEmpty = empty.map(splitPath).filter { !$0.project.isEmpty || !$0.units.isEmpty }
        return bots.allSatisfy { project($0).isEmpty } && parsedEmpty.allSatisfy { $0.project.isEmpty }
    }

    /// The rows to draw, given the folded paths and optional empty folders kept on this device.
    static func rows(_ bots: [BotStats], folded: Set<String>, empty: [String] = []) -> [Row] {
        let parsedEmpty = empty.map(splitPath).filter { !$0.project.isEmpty || !$0.units.isEmpty }
        let projects = ordered(bots.map(project).filter { !$0.isEmpty } + parsedEmpty.map(\.project).filter { !$0.isEmpty })
        if projects.isEmpty {
            return inside(bots.map { ($0, units($0)) }, empty: parsedEmpty.map(\.units).filter { !$0.isEmpty }, path: "", depth: 0, folded: folded)
        }
        var out: [Row] = []
        for p in projects + [""] {
            let inP = bots.filter { project($0).localizedCaseInsensitiveCompare(p) == .orderedSame }
            let emptyP = parsedEmpty.filter { $0.project.localizedCaseInsensitiveCompare(p) == .orderedSame }.map(\.units).filter { !$0.isEmpty }
            if p.isEmpty && inP.isEmpty && emptyP.isEmpty { continue }
            let path = p.isEmpty ? noProjectPath : p
            let isFolded = folded.contains(path)
            out.append(Row(id: "folder:" + path, depth: 0, kind: .folder(name: p, path: path, count: inP.count, folded: isFolded)))
            if !isFolded { out += inside(inP.map { ($0, units($0)) }, empty: emptyP, path: path, depth: 1, folded: folded) }
        }
        return out
    }

    /// A folder's content: its own Bots, then its subfolders A-Z (each with its content unless folded).
    private static func inside(_ bots: [(BotStats, [String])], empty: [[String]], path: String, depth: Int, folded: Set<String>) -> [Row] {
        var out: [Row] = []
        for (b, rest) in bots where rest.isEmpty {
            out.append(Row(id: "bot:" + b.id, depth: depth, kind: .bot(b)))
        }
        var seen: [String: String] = [:]
        for n in bots.compactMap({ $0.1.first }) + empty.compactMap({ $0.first }) {
            let k = n.lowercased()
            if seen[k] == nil { seen[k] = n }
        }
        for n in seen.values.sorted(by: { $0.localizedCaseInsensitiveCompare($1) == .orderedAscending }) {
            let sub: [(BotStats, [String])] = bots
                .filter { $0.1.first?.localizedCaseInsensitiveCompare(n) == .orderedSame }
                .map { ($0.0, Array($0.1.dropFirst())) }
            let subEmpty: [[String]] = empty
                .filter { $0.first?.localizedCaseInsensitiveCompare(n) == .orderedSame }
                .map { Array($0.dropFirst()) }
                .filter { !$0.isEmpty }
            let p = path.isEmpty ? n : path + " / " + n
            let isFolded = folded.contains(p)
            out.append(Row(id: "folder:" + p, depth: depth, kind: .folder(name: n, path: p, count: sub.count, folded: isFolded)))
            if !isFolded { out += inside(sub, empty: subEmpty, path: p, depth: depth + 1, folded: folded) }
        }
        return out
    }
}
