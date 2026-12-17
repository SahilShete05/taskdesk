import SwiftUI
import XCTest
@testable import Taskdesk

/// The search rule (SearchMatch.swift): every case of web/search.cases.json, the same cases web/search.test.ts and
/// Android's SearchMatchTest run.
final class SearchMatchTests: XCTestCase {
    struct Cases: Decodable { var cases: [Case] }
    struct Case: Decodable {
        var name: String
        var fold: String?
        var folded: String?
        var terms: String?
        var list: [String]?
        var fields: [String?]?
        var q: String?
        var score: Int?
        var text: String?
        var ranges: [[Int]]?
    }

    func testCases() throws {
        let url = try XCTUnwrap(Bundle(for: SearchMatchTests.self).url(forResource: "search.cases", withExtension: "json"))
        let cases = try JSONDecoder().decode(Cases.self, from: Data(contentsOf: url)).cases
        XCTAssertGreaterThanOrEqual(cases.count, 40)
        for c in cases {
            if let f = c.fold {
                XCTAssertEqual(SearchMatch.fold(f), c.folded, c.name)
            } else if let t = c.terms {
                XCTAssertEqual(SearchMatch.terms(t), c.list, c.name)
            } else if let fields = c.fields {
                // A missing "score" is null in the file: no match.
                XCTAssertEqual(SearchMatch.score(fields, c.q ?? ""), c.score, c.name)
                XCTAssertEqual(SearchMatch.matches(fields, c.q ?? ""), c.score != nil, c.name)
            } else if let text = c.text {
                let got = SearchMatch.highlight(text, c.q ?? "").map { [$0.lowerBound, $0.upperBound] }
                XCTAssertEqual(got, c.ranges ?? [], c.name)
            } else {
                XCTFail("unknown case \(c.name)")
            }
        }
    }

    func testFilterKeepsOrderRankPutsBestFirst() {
        let rows = ["Redeploy", "Notes", "Deploy", "Deploy flow"]
        XCTAssertEqual(SearchMatch.filter(rows, "deploy") { [$0] }, ["Redeploy", "Deploy", "Deploy flow"])
        XCTAssertEqual(SearchMatch.rank(rows, "deploy") { [$0] }, ["Deploy", "Deploy flow", "Redeploy"])
        XCTAssertEqual(SearchMatch.rank(rows, "  ") { [$0] }, rows)
    }

    func testHighlightedText() {
        let a = SearchMatch.highlighted("Straße 5", "ss")
        XCTAssertEqual(String(a.characters), "Straße 5")
        let marked = a.runs.filter { $0.backgroundColor != nil }.map { String(a[$0.range].characters) }
        XCTAssertEqual(marked, ["ß"])
    }
}
