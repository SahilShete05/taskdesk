import XCTest
@testable import Taskdesk

/// The list without the archive and the archive's pages (server/tasklist.ts, web/tasksync.ts): the same merge rules.
final class TaskListMergeTests: XCTestCase {
    private func task(_ id: String, _ status: String, _ updatedAt: Double) throws -> TaskItem {
        try JSONDecoder().decode(TaskItem.self, from: Data(#"{"id":"\#(id)","title":"T","cwd":"/tmp","status":"\#(status)","busy":false,"pending":null,"updatedAt":\#(updatedAt)}"#.utf8))
    }

    func testLoadedListKeepsArchivedPages() throws {
        let have = [try task("arch", "archived", 5), try task("back", "archived", 5), try task("gone", "input", 5)]
        let loaded = [try task("back", "input", 9)]
        let out = Store.mergeLoaded(have, loaded)
        XCTAssertEqual(out.map { "\($0.id):\($0.status)" }, ["back:input", "arch:archived"])
    }

    func testPageAddsAndReplacesOlderCopies() throws {
        let have = [try task("a", "archived", 5), try task("b", "input", 9)]
        let out = Store.mergeSome(have, [try task("a", "archived", 6), try task("b", "archived", 2), try task("c", "archived", 1)])
        XCTAssertEqual(out.map { "\($0.id):\(Int($0.updatedAt))" }, ["a:6", "b:9", "c:1"])
    }

    func testArchivePageDecodes() throws {
        let page = try JSONDecoder().decode(ArchivePage.self, from: Data(#"{"tasks":[],"next":"12_ab"}"#.utf8))
        XCTAssertEqual(page.next, "12_ab")
        XCTAssertNil(try JSONDecoder().decode(ArchivePage.self, from: Data(#"{"tasks":[],"next":null}"#.utf8)).next)
    }

    func testMergesDeduplicateIds() throws {
        let dupLoaded = [try task("a", "input", 10), try task("a", "input", 8), try task("b", "input", 7)]
        let dupHave = [try task("a", "archived", 6), try task("a", "archived", 5), try task("arch", "archived", 5), try task("arch", "archived", 4)]
        let merged = Store.mergeLoaded(dupHave, dupLoaded)
        XCTAssertEqual(merged.map { "\($0.id):\($0.status):\(Int($0.updatedAt))" }, ["a:input:10", "b:input:7", "arch:archived:5"])

        let dupPage = [try task("c", "archived", 3), try task("c", "archived", 2), try task("a", "archived", 1)]
        let paged = Store.mergeSome(merged + [try task("arch", "archived", 4)], dupPage)
        XCTAssertEqual(paged.map { "\($0.id):\(Int($0.updatedAt))" }, ["a:10", "b:7", "arch:5", "c:3"])
    }

    func testWithStartingKeepsPendingNewTasksAcrossListRefresh() throws {
        let server = [try task("a", "input", 10), try task("b", "working", 8)]
        let pendingNew = try task("new1", "working", 20)
        let pendingArrived = try task("b", "working", 15)
        let out = Store.withStarting(server, starting: ["new1": pendingNew, "b": pendingArrived])
        XCTAssertEqual(out.map(\.id), ["new1", "a", "b"])
        // Once the server has "b", the server's copy wins (no duplicate).
        XCTAssertEqual(out.first(where: { $0.id == "b" })?.updatedAt, 8)
    }

    func testStartingNotYetGraceWindow() {
        let t0 = Date(timeIntervalSince1970: 1_000)
        let started = ["new1": t0]
        XCTAssertTrue(Store.startingNotYet(code: 404, id: "new1", startedAt: started, now: t0.addingTimeInterval(1)))
        XCTAssertTrue(Store.startingNotYet(code: 404, id: "new1", startedAt: started, now: t0.addingTimeInterval(Store.startingGrace - 1)))
        XCTAssertFalse(Store.startingNotYet(code: 404, id: "new1", startedAt: started, now: t0.addingTimeInterval(Store.startingGrace)))
        XCTAssertFalse(Store.startingNotYet(code: 500, id: "new1", startedAt: started, now: t0.addingTimeInterval(1)))
        XCTAssertFalse(Store.startingNotYet(code: 404, id: "other", startedAt: started, now: t0.addingTimeInterval(1)))
    }

    @MainActor
    func testStoreStartFinishAndDrop() throws {
        let store = Store()
        let t = try task("new1", "working", 100)
        store.start(t)
        XCTAssertTrue(store.isStarting("new1"))
        XCTAssertTrue(store.isRecentlyStarted("new1"))
        XCTAssertEqual(store.task("new1")?.id, "new1")

        store.finishStarting("new1", task: t)
        XCTAssertFalse(store.isStarting("new1"))
        // Still within the grace window right after finishStarting.
        XCTAssertTrue(store.isRecentlyStarted("new1"))
        XCTAssertEqual(store.task("new1")?.id, "new1")

        store.drop("new1")
        XCTAssertFalse(store.isStarting("new1"))
        XCTAssertFalse(store.isRecentlyStarted("new1"))
        XCTAssertNil(store.task("new1"))
        XCTAssertEqual(store.droppedTaskId, "new1")
    }
}
