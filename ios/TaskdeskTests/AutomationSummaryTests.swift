import XCTest
@testable import Taskdesk

/// The Automation row's one-line summary (AutomationRow.summary in NoteRow.swift) against
/// shared/items/originsummary.cases.json, the same cases as shared/items/originsummary.test.ts and Android's
/// AutomationSummaryTest.
final class AutomationSummaryTests: XCTestCase {
    func testCases() throws {
        let url = try XCTUnwrap(Bundle(for: AutomationSummaryTests.self).url(forResource: "originsummary.cases", withExtension: "json"))
        let root = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        let cases = try XCTUnwrap(root["cases"] as? [[String: Any]])
        XCTAssertGreaterThanOrEqual(cases.count, 7)
        for c in cases {
            let text = c["text"] as? String ?? ""
            XCTAssertEqual(AutomationRow.summary(text), c["summary"] as? String, text)
        }
        let errorCases = try XCTUnwrap(root["errorCases"] as? [[String: Any]])
        XCTAssertGreaterThanOrEqual(errorCases.count, 5)
        for c in errorCases {
            let text = c["text"] as? String ?? ""
            XCTAssertEqual(Notes.errorSummary(text), c["summary"] as? String, text)
        }
    }
}
