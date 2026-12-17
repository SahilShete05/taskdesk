import XCTest
@testable import Taskdesk

final class SideHideTests: XCTestCase {
    func testReadEmptyOrBrokenHidesNothing() {
        XCTAssertEqual(SideHide.read(nil), [])
        XCTAssertEqual(SideHide.read(""), [])
        XCTAssertEqual(SideHide.read("not json"), [])
        XCTAssertEqual(SideHide.read("{}"), [])
        XCTAssertEqual(SideHide.read("[\"unknown\",\"inbox\"]"), [])
    }

    func testReadKnownRowsAndDeduplicates() {
        XCTAssertEqual(SideHide.read("[\"todos\",\"later\",\"todos\",\"inbox\"]"), [.later, .todos])
        // A Bots hidden by an older version is ignored: Bots follow Show Bots.
        XCTAssertEqual(SideHide.read("[\"bots\",\"later\"]"), [.later])
    }

    func testSetAndEncodeRoundTrip() {
        let a = SideHide.set([], .scheduled, hide: true)
        XCTAssertFalse(SideHide.isShown(a, .scheduled))
        XCTAssertTrue(SideHide.isShown(a, .todos))

        let b = SideHide.set(a, .later, hide: true)
        XCTAssertEqual(SideHide.encode(b), "[\"later\",\"scheduled\"]")
        XCTAssertEqual(SideHide.read(SideHide.encode(b)), [.later, .scheduled])

        let c = SideHide.set(b, .scheduled, hide: false)
        XCTAssertEqual(SideHide.encode(c), "[\"later\"]")
        XCTAssertTrue(SideHide.isShown(c, .scheduled))
    }
}
