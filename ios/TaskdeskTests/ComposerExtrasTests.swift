import XCTest
@testable import Taskdesk

final class ComposerExtrasTests: XCTestCase {
    func testRepeatScheduleRoundTrip() {
        let day = RepeatSchedule(kind: .day, hour: 8, minute: 30, weekday: 1, dayOfMonth: 1, cron: "")
        XCTAssertEqual(day.toCron(), "30 8 * * *")
        XCTAssertEqual(RepeatSchedule.fromCron("30 8 * * *").kind, .day)

        let weekday = RepeatSchedule.weekdayDefault
        XCTAssertEqual(weekday.toCron(), "0 9 * * 1-5")
        XCTAssertEqual(RepeatSchedule.fromCron("0 9 * * 1-5").kind, .weekday)

        let week = RepeatSchedule(kind: .week, hour: 14, minute: 15, weekday: 3, dayOfMonth: 1, cron: "")
        XCTAssertEqual(week.toCron(), "15 14 * * 3")
        let parsedWeek = RepeatSchedule.fromCron("15 14 * * 3")
        XCTAssertEqual(parsedWeek.kind, .week)
        XCTAssertEqual(parsedWeek.weekday, 3)

        let month = RepeatSchedule(kind: .month, hour: 10, minute: 0, weekday: 1, dayOfMonth: 15, cron: "")
        XCTAssertEqual(month.toCron(), "0 10 15 * *")
        let parsedMonth = RepeatSchedule.fromCron("0 10 15 * *")
        XCTAssertEqual(parsedMonth.kind, .month)
        XCTAssertEqual(parsedMonth.dayOfMonth, 15)

        XCTAssertNil(RepeatSchedule.off.toCron())
    }

    func testCronValidation() {
        XCTAssertNil(RepeatSchedule.cronProblem("0 9 * * 1-5"))
        XCTAssertNotNil(RepeatSchedule.cronProblem("0 9 * *"))
        XCTAssertNotNil(RepeatSchedule.cronProblem("*/5 * * * *"))
        XCTAssertNotNil(RepeatSchedule.cronProblem("0 9 15 6 *"))
    }

    func testFolderRefRules() {
        XCTAssertTrue(FolderRefRules.atTrigger("@"))
        XCTAssertTrue(FolderRefRules.atTrigger("check @"))
        XCTAssertFalse(FolderRefRules.atTrigger("a@"))
        XCTAssertEqual(FolderRefRules.folderLabel("src/ui/"), "@src/ui/")
        XCTAssertEqual(FolderRefRules.homePath("/home/alex/project"), "~/project")
        XCTAssertEqual(FolderRefRules.homePath("/Users/alex/project"), "~/project")
        XCTAssertEqual(FolderRefRules.insertFolder("check @", label: "@src/ui/", replaceTrailingAt: true), "check @src/ui/ ")
        XCTAssertEqual(FolderRefRules.insertFolder("check", label: "@src/ui/", replaceTrailingAt: false), "check @src/ui/ ")
        XCTAssertEqual(FolderRefRules.matchFolders(["docs/guide", "src/ui"], query: "ui"), ["src/ui", "docs/guide"])
    }

    func testImageRefRules() {
        XCTAssertEqual(ImageRefRules.insertRef("", 1), "[image #1] ")
        XCTAssertEqual(ImageRefRules.insertRef("Look", 1), "Look [image #1] ")
        XCTAssertEqual(ImageRefRules.dropRef("Compare [image #1] [image #2] [image #3]", 2), "Compare [image #1] [image #2]")
    }
}
