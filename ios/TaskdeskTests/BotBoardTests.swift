import XCTest
@testable import Taskdesk

/// The Bots board rules (BotBoard.swift, BotTree.swift): filtering, empty folders, folder rename/delete path
/// transforms, custom ordering, and fixed Bots (Personal Assistant, Inbox manager).
final class BotBoardTests: XCTestCase {
    private func bot(_ id: String, _ company: String? = nil, unit: String? = nil, channel: String? = nil, working: Bool = false, needsYou: Bool = false) throws -> BotStats {
        var info: [String: Any] = ["name": id, "face": "🤖", "job": "job-\(id)", "budget": 0, "level": 1]
        if let company { info["company"] = company }
        if let unit { info["unit"] = unit }
        var row: [String: Any] = ["id": id, "title": id, "bot": info, "spent": 0, "budget": 0, "budgetState": "ok", "shipped": 0, "needsYou": needsYou, "working": working]
        if let channel { row["channel"] = channel }
        if channel == "inbox" {
            row["ib"] = ["on": true, "waiting": 3, "looked": 12, "archived": 5, "drafts": 2, "needs": 1]
        }
        return try JSONDecoder().decode(BotStats.self, from: JSONSerialization.data(withJSONObject: row))
    }

    func testInboxManagerIsFixedAndInPersonal() throws {
        let im = try bot("im", channel: "inbox")
        XCTAssertTrue(im.isInboxManager)
        XCTAssertTrue(im.isFixed)
        XCTAssertEqual(im.ib?.waiting, 3)
        XCTAssertEqual(BotTree.project(im), BotTree.personal)
        let rows = BotTree.rows([im], folded: [])
        XCTAssertEqual(rows.map(\.id), ["folder:Personal", "bot:im"])
    }

    func testEmptyFoldersAppearInTree() throws {
        let b = try bot("a", "Acme")
        let rows = BotTree.rows([b], folded: [], empty: ["Acme / Platform", "Growth"])
        XCTAssertEqual(rows.map(\.id), [
            "folder:Acme",
            "bot:a",
            "folder:Acme / Platform",
            "folder:Growth",
        ])
    }

    func testRenameAndDeleteFolderPaths() {
        XCTAssertEqual(BotBoard.renamedPath("Acme / Eng", toName: "Platform"), "Acme / Platform")
        XCTAssertEqual(BotBoard.change("Acme / Eng / QA", from: "Acme / Eng", to: "Acme / Platform"), "Acme / Platform / QA")
        XCTAssertEqual(BotBoard.change("Acme / Eng / QA", from: "Acme / Eng", to: nil), "Acme")
        XCTAssertEqual(BotBoard.change("Acme", from: "Acme", to: nil), "")
    }

    func testFilterAndOrder() throws {
        let a = try bot("alpha", "Acme", working: true)
        let b = try bot("beta", "Acme", needsYou: true)
        let im = try bot("im", channel: "inbox", working: true)
        XCTAssertTrue(BotBoard.matches(a, text: "alp", state: "working", group: "Acme"))
        XCTAssertFalse(BotBoard.matches(b, text: "", state: "working", group: "Acme"))
        XCTAssertTrue(BotBoard.matches(b, text: "", state: "needs", group: "Acme"))
        XCTAssertFalse(BotBoard.matches(im, text: "", state: "working", group: nil))
        XCTAssertTrue(BotBoard.matches(im, text: "inbox", state: "", group: BotTree.personal))

        let ordered = BotBoard.ordered([a, b], order: ["beta", "alpha"])
        XCTAssertEqual(ordered.map(\.id), ["beta", "alpha"])
    }
}
