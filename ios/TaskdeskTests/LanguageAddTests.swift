import XCTest
@testable import Taskdesk

/// Settings › Voice › Languages: the search of "Add a language", the web's rules (web/langsearch.test.ts).
final class LanguageAddTests: XCTestCase {
    private let rows: [LanguageAdd.Row] = [
        .init(code: "de", name: "German", native: "Deutsch"),
        .init(code: "mi", name: "Māori", native: "Māori"),
        .init(code: "fr", name: "French", native: "Français"),
        .init(code: "ms", name: "Malay", native: "Melayu"),
        .init(code: "ml", name: "Malayalam", native: "മലയാളം"),
        .init(code: "en", name: "English", native: "English"),
    ]

    func testScore() {
        XCTAssertEqual(LanguageAdd.score(rows[0], "deu"), 4)
        XCTAssertEqual(LanguageAdd.score(rows[0], "de"), 0)
        XCTAssertEqual(LanguageAdd.score(rows[1], "maori"), 0)
        XCTAssertEqual(LanguageAdd.score(rows[2], "francais"), 0)
        XCTAssertEqual(LanguageAdd.score(rows[0], "xyz"), -1)
    }

    func testQueryOrder() {
        XCTAssertEqual(LanguageAdd.list(rows, "mala", suggested: []).rest.map(\.code), ["ms", "ml"])
        XCTAssertEqual(LanguageAdd.list(rows, "ma", suggested: []).rest.map(\.code), ["ms", "ml", "mi", "de"])
    }

    func testSuggestedFirst() {
        let l = LanguageAdd.list(rows, "", suggested: ["fr", "en"])
        XCTAssertEqual(l.suggested.map(\.code), ["fr", "en"])
        XCTAssertEqual(l.rest.map(\.code), ["de", "ms", "ml", "mi"])
    }

    func testSuggest() {
        XCTAssertEqual(LanguageAdd.suggest(["de", "fr", "en", "es"], device: ["fr-CH", "de"]), ["fr", "de", "en", "es"])
        XCTAssertEqual(LanguageAdd.suggest(["it"], device: ["xx"]), ["it"])
    }
}
