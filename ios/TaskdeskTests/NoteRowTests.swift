import XCTest
@testable import Taskdesk

/// Taskdesk's own lines in the chat (NoteRow.swift) against shared/items/noteitem.cases.json, the same cases as
/// shared/items/noteitem.test.ts and the Android app's NoteRowTest: the line in English and German from the server's item.
final class NoteRowTests: XCTestCase {
    func testCases() throws {
        let url = try XCTUnwrap(Bundle(for: NoteRowTests.self).url(forResource: "noteitem.cases", withExtension: "json"))
        let root = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        let cases = try XCTUnwrap(root["cases"] as? [[String: Any]])
        XCTAssertGreaterThanOrEqual(cases.count, 12)
        let german = L10n.loadGerman(bundle: Bundle(for: L10n.self))
        for c in cases {
            let name = c["name"] as? String ?? ""
            // The event as the server sends it: its kind, text and by with the item's fields.
            var obj: [String: Any] = ["id": "n", "at": 1]
            for (k, v) in c["ev"] as? [String: Any] ?? [:] { obj[k] = v }
            for (k, v) in c["item"] as? [String: Any] ?? [:] { obj[k] = v }
            let e = try JSONDecoder().decode(ChatEvent.self, from: JSONSerialization.data(withJSONObject: obj))
            XCTAssertEqual(Notes.text(e) { translate(.en, $0, $1, german: [:]) }, c["en"] as? String, name)
            XCTAssertEqual(Notes.text(e) { translate(.de, $0, $1, german: german) }, c["de"] as? String, name)
            let tone = (c["item"] as? [String: Any])?["tone"] as? String
            XCTAssertEqual(Notes.tone(e), tone, name)
            XCTAssertFalse(Notes.symbol(e.icon, kind: e.kind).isEmpty, name)
        }
    }

    /// An older server sends no item: the text as it came, an error in red.
    func testOlderServer() {
        let e = ChatEvent(id: "e", at: 1, kind: "error", text: "boom")
        XCTAssertEqual(Notes.text(e), "boom")
        XCTAssertEqual(Notes.tone(e), "danger")
        XCTAssertEqual(Notes.tone(ChatEvent(id: "s", at: 1, kind: "status", text: "x")), "info")
    }

    /// Status notes can carry a structured `action: { key, arg }` object while orchestrator notes use a string `action`.
    func testActionDecodesBothObjectAndString() throws {
        let raw = """
        [
          {
            "id": "s1", "at": 1, "kind": "status", "text": "Out of credits.",
            "action": { "key": "switchAccount" },
            "item": { "id": "s1", "type": "notice", "at": 1, "status": "completed", "tone": "warn", "text": "Out of credits.", "action": { "key": "switchAccount" } }
          },
          { "id": "o1", "at": 2, "kind": "orchestrator", "action": "continue", "text": "Go on." }
        ]
        """
        let decoded = try JSONDecoder().decode([ChatEvent].self, from: Data(raw.utf8))
        XCTAssertEqual(decoded.count, 2)
        XCTAssertNil(decoded[0].action)
        if case .notice(let n) = decoded[0].item {
            XCTAssertEqual(n.action?.key, .switchAccount)
        } else {
            XCTFail("expected notice item")
        }
        XCTAssertEqual(decoded[1].action, "continue")
    }
}
