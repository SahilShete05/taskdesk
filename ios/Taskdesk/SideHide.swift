import Foundation

/// Navigation sections the person can hide on this device (Settings › App › Sidebar, matching web/sidehide.ts).
/// Inbox has its own switch under App › Advanced, so the phone apps configure Later, Scheduled, To-dos and Bots.
enum SideRow: String, CaseIterable, Identifiable {
    case later
    case scheduled
    case todos
    case bots

    var id: String { rawValue }

    /// The rows Settings › App › Sidebar lists: To-dos has its one switch on Settings › To-dos (web/sidehide.ts
    /// SIDEBAR_GROUP_ROWS); its saved hide stays the same.
    static let sidebarGroup: [SideRow] = allCases.filter { $0 != .todos }

    /// The English tr() key of the switch label (from SettingsTree.App).
    var label: String {
        switch self {
        case .later: return SettingsTree.App.later
        case .scheduled: return SettingsTree.App.scheduled
        case .todos: return SettingsTree.App.todos
        case .bots: return SettingsTree.App.bots
        }
    }
}

/// Device-local visibility of navigation sections (UserDefaults JSON array, same format as web/sidehide.ts).
enum SideHide {
    static let key = "side:hidden"

    /// Known hidden rows from the stored JSON array; missing or broken input hides nothing.
    static func read(_ raw: String?) -> Set<SideRow> {
        guard let raw, !raw.isEmpty, let data = raw.data(using: .utf8),
              let arr = try? JSONDecoder().decode([String].self, from: data)
        else { return [] }
        return Set(arr.compactMap(SideRow.init(rawValue:)))
    }

    /// Encode hidden rows in canonical SideRow order as a JSON array string.
    static func encode(_ hidden: Set<SideRow>) -> String {
        let ordered = SideRow.allCases.filter { hidden.contains($0) }.map(\.rawValue)
        guard let data = try? JSONEncoder().encode(ordered),
              let str = String(data: data, encoding: .utf8)
        else { return "[]" }
        return str
    }

    /// Hide (or show again) one section.
    static func set(_ hidden: Set<SideRow>, _ row: SideRow, hide: Bool) -> Set<SideRow> {
        var next = hidden
        if hide { next.insert(row) } else { next.remove(row) }
        return next
    }

    static func isShown(_ hidden: Set<SideRow>, _ row: SideRow) -> Bool {
        !hidden.contains(row)
    }
}
