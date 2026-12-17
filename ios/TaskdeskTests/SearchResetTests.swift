import XCTest
@testable import Taskdesk

/// Inline search fields observe this token to clear their query and keyboard focus.
@MainActor
final class SearchResetTests: XCTestCase {
    func testClearBumpsToken() {
        let reset = SearchReset.shared
        let before = reset.token
        reset.clear()
        XCTAssertEqual(reset.token, before &+ 1)
    }


}
