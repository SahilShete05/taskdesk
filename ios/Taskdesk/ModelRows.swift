import Foundation

/// The model picker's rules, the same as the web's (web/modelpicker.ts `rowsFor`, `initialTab`, `kindTags`): which rows
/// the ♥ tab, a provider tab or a search shows. Every case of web/modelpicker.cases.json runs in ModelRowsTests (and in
/// the web and Android tests): change them together. Pure.
enum ModelRows {
    /// The ♥ tab's id (the web's FAV).
    static let fav = "★"
    /// Rows of a provider tab before "Show more".
    static let shown = 8

    struct Pick: Codable, Equatable, Hashable { var provider: String; var model: String }
    struct Provider: Codable, Equatable {
        var id: String
        var name: String
        var kind: String
        var ready: Bool?
        var agent: String?
        init(id: String, name: String, kind: String, ready: Bool? = nil, agent: String? = nil) {
            self.id = id; self.name = name; self.kind = kind; self.ready = ready; self.agent = agent
        }
        // The kindTags cases have no name.
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            self.init(id: try c.decode(String.self, forKey: .id), name: try c.decodeIfPresent(String.self, forKey: .name) ?? "", kind: try c.decode(String.self, forKey: .kind),
                      ready: try c.decodeIfPresent(Bool.self, forKey: .ready), agent: try c.decodeIfPresent(String.self, forKey: .agent))
        }
    }
    struct Model: Codable, Equatable { var provider: String; var id: String; var label: String?; var isDefault: Bool? }

    struct Row: Codable, Equatable {
        var kind: String  // "model" or "more"
        var provider: String
        var id: String = ""
        var label: String = ""
        var isDefault: Bool? = nil
        var typed: Bool? = nil
        var recent: Bool? = nil
        var open: Bool? = nil
        init(kind: String, provider: String, id: String = "", label: String = "", isDefault: Bool? = nil, typed: Bool? = nil, recent: Bool? = nil, open: Bool? = nil) {
            self.kind = kind; self.provider = provider; self.id = id; self.label = label
            self.isDefault = isDefault; self.typed = typed; self.recent = recent; self.open = open
        }
        // The cases' "more" rows have no id or label.
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            self.init(kind: try c.decode(String.self, forKey: .kind), provider: try c.decode(String.self, forKey: .provider),
                      id: try c.decodeIfPresent(String.self, forKey: .id) ?? "", label: try c.decodeIfPresent(String.self, forKey: .label) ?? "",
                      isDefault: try c.decodeIfPresent(Bool.self, forKey: .isDefault), typed: try c.decodeIfPresent(Bool.self, forKey: .typed),
                      recent: try c.decodeIfPresent(Bool.self, forKey: .recent), open: try c.decodeIfPresent(Bool.self, forKey: .open))
        }
        var isModel: Bool { kind == "model" }
        /// SwiftUI's id: a typed row and a listed row of the same id differ.
        var key: String { "\(kind):\(typed == true ? "t" : "")\(provider)/\(id)" }
        static func == (a: Row, b: Row) -> Bool {
            a.kind == b.kind && a.provider == b.provider && a.id == b.id && a.label == b.label && (a.isDefault ?? false) == (b.isDefault ?? false)
                && (a.typed ?? false) == (b.typed ?? false) && (a.recent ?? false) == (b.recent ?? false) && (a.open ?? false) == (b.open ?? false)
        }
    }

    private static let auto = Row(kind: "model", provider: "auto", id: "auto", label: "Automatic")  // i18n-ignore: translated where shown

    /// Providers of the same kind (two OpenRouter keys) share a logo; each gets a small number. ACP agents: per agent.
    static func kindTags(_ ps: [Provider]) -> [String: String] {
        func key(_ p: Provider) -> String { p.kind == "acp" ? "acp:\(p.agent ?? "")" : p.kind }
        var out: [String: String] = [:]
        for p in ps {
            let same = ps.filter { key($0) == key(p) }
            if same.count > 1, let i = same.firstIndex(where: { $0.id == p.id }) { out[p.id] = String(i + 1) }
        }
        return out
    }

    /// The logo of a provider: an ACP agent's own, else its kind's (web api.ts `logoKey`).
    static func logoKey(_ p: Provider) -> String { p.kind == "acp" && !(p.agent ?? "").isEmpty ? p.agent! : p.kind }

    static func initialTab(providers: [Provider], favs: [Pick], recents: [Pick] = [], current: Pick, only: String? = nil, auto: Bool = false) -> String {
        if let only { return only }
        let cur = providers.first { $0.id == current.provider }
        if let cur, cur.ready == false { return cur.id }
        if !favs.isEmpty || !recents.isEmpty || (auto && current.provider == "auto") { return fav }
        return cur?.id ?? providers.first?.id ?? fav
    }

    /// Shared search score first, with favorite models first among equally relevant results.
    static func score(_ query: String, _ fields: [String?], fav: Bool) -> Int? {
        SearchMatch.score(fields, query).map { $0 * 2 + (fav ? 0 : 1) }
    }

    static func rows(models: [Model], providers: [Provider], favs: [Pick], recents: [Pick] = [], tab: String, q: String, open: Set<String>, auto: Bool, current: Pick) -> [Row] {
        let ids = Set(providers.map(\.id))
        let order = Dictionary(providers.enumerated().map { ($1.id, $0) }, uniquingKeysWith: { a, _ in a })
        func isFav(_ provider: String, _ id: String) -> Bool { favs.contains { $0.provider == provider && $0.model == id } }
        let defaults = Set(models.filter { $0.isDefault == true && !$0.id.isEmpty }.map(\.provider))
        let allModels = models.filter { ids.contains($0.provider) }
        let list = allModels.filter { !$0.id.isEmpty || !defaults.contains($0.provider) }
        func kindOf(_ id: String) -> String? { providers.first { $0.id == id }?.kind }
        func isAntigravity(_ id: String) -> Bool { kindOf(id) == "antigravity" }
        func row(_ m: Model) -> Row {
            let label = (m.label ?? "").isEmpty ? m.id : m.label!
            let d = m.isDefault == true || (m.id.isEmpty && defaults.contains(m.provider))
            return Row(kind: "model", provider: m.provider, id: m.id, label: label, isDefault: d ? true : nil)
        }
        if !SearchMatch.terms(q).isEmpty {
            func name(_ id: String) -> String { providers.first { $0.id == id }?.name ?? id }
            let hits = list.enumerated()
                .compactMap { i, m -> (Model, Int, Int)? in
                    guard let s = score(q, [m.label, m.id, name(m.provider), kindOf(m.provider)], fav: isFav(m.provider, m.id)) else { return nil }
                    return (m, i, s)
                }
                .sorted { $0.2 != $1.2 ? $0.2 < $1.2 : $0.1 < $1.1 }
                .prefix(60)
                .map { row($0.0) }
            let autoRow = auto && SearchMatch.matches(["Automatic", "auto"], q) ? [Self.auto] : []
            // A typed id the lists do not have: on the provider in view (or the current model's), never Claude.
            let target: String? = tab != fav && tab != "claude" ? tab : current.provider != "claude" && ids.contains(current.provider) ? current.provider : nil
            let raw = q.trimmingCharacters(in: .whitespacesAndNewlines)
            var typed: [Row] = []
            if let target, !isAntigravity(target), raw.range(of: #"^[A-Za-z0-9_.:/@-]+$"#, options: .regularExpression) != nil,
               !list.contains(where: { $0.provider == target && $0.id == raw }), kindOf(target) != "claude" {
                typed = [Row(kind: "model", provider: target, id: raw, label: "Use “\(raw)”", typed: true)]  // i18n-ignore: an id
            }
            return autoRow + hits + typed
        }
        if tab == fav {
            let favRows: [Row] = favs.enumerated()
                .filter { _, f in ids.contains(f.provider) && (!isAntigravity(f.provider) || allModels.contains { $0.provider == f.provider && $0.id == f.model }) }
                .map { i, f in (f, i, allModels.firstIndex { $0.provider == f.provider && $0.id == f.model }) }
                .sorted { a, b in
                    let pa = order[a.0.provider] ?? 0, pb = order[b.0.provider] ?? 0
                    if pa != pb { return pa < pb }
                    return (a.2 ?? 1_000_000 + a.1) < (b.2 ?? 1_000_000 + b.1)
                }
                .map { f, _, m in m.map { row(allModels[$0]) } ?? Row(kind: "model", provider: f.provider, id: f.model, label: f.model) }
            // Then, per provider that is ready, its last used model and its recommended one (when not shown already).
            var seen = Set(favRows.map { "\($0.provider)\u{0}\($0.id)" })
            var more: [Row] = []
            func add(_ r: Row) {
                let k = "\(r.provider)\u{0}\(r.id)"
                if seen.contains(k) { return }
                seen.insert(k)
                more.append(r)
            }
            for p in providers where p.ready != false {
                if let last = recents.first(where: { $0.provider == p.id }) {
                    if let m = allModels.first(where: { $0.provider == p.id && $0.id == last.model }) {
                        var r = row(m); r.recent = true; add(r)
                    } else if !isAntigravity(p.id) {
                        add(Row(kind: "model", provider: p.id, id: last.model, label: last.model, recent: true))
                    }
                }
                if let rec = list.first(where: { $0.provider == p.id && ($0.isDefault == true || $0.id.isEmpty) }) { add(row(rec)) }
            }
            return (auto ? [Self.auto] : []) + favRows + more
        }
        let mine = list.filter { $0.provider == tab }
        let sorted = mine.filter { $0.isDefault == true } + mine.filter { $0.isDefault != true && isFav($0.provider, $0.id) } + mine.filter { $0.isDefault != true && !isFav($0.provider, $0.id) }
        if sorted.count <= shown + 1 { return sorted.map(row) }
        // The current model stays visible when folded.
        let isOpen = open.contains(tab) || (sorted.firstIndex { $0.provider == current.provider && $0.id == current.model } ?? -1) >= shown
        return (isOpen ? sorted : Array(sorted.prefix(shown))).map(row) + [Row(kind: "more", provider: tab, open: isOpen)]
    }

    // ---- The last picks on this device, newest first (the ♥ tab shows each provider's last one) ----
    private static let recentKey = "model-recent"
    static func recents(_ d: UserDefaults = .standard) -> [Pick] {
        guard let data = d.data(forKey: recentKey), let v = try? JSONDecoder().decode([Pick].self, from: data) else { return [] }
        return v
    }
    static func saveRecent(_ p: Pick, _ d: UserDefaults = .standard) {
        if p.provider == "auto" { return }
        let next = Array(([p] + recents(d).filter { $0 != p }).prefix(20))
        if let data = try? JSONEncoder().encode(next) { d.set(data, forKey: recentKey) }
    }
}
