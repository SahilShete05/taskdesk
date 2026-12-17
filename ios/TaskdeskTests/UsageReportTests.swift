import XCTest
@testable import Taskdesk

/// The phone's AI cost page (UsageReport.swift): it reads GET /api/usage and says the same as web/Usage.tsx.
final class UsageReportTests: XCTestCase {
    private func summary(_ extra: String = "") -> UsageSummary {
        let json = """
        {"from":0,"to":1,"days":7,"scope":"all","total":{"cost":200,"paid":50,"perUse":10,"subscriptions":40,"calls":1234,"tokens":9},
         "fees":[{"id":"a1","vendor":"claude","label":"Alice","plan":null,"planName":null,"source":null,"monthly":null,"inPeriod":0},
                 {"id":"openai:bob","vendor":"openai","label":"Bob · Codex","plan":"plus","planName":"Plus","source":"api","monthly":20,"inPeriod":4.6}],
         "feesEditable":true,
         "plans":{"claude":{"list":[],"fetched":null,"error":null,"source":"claude.com/pricing"},"openai":{"list":[],"fetched":1,"error":null,"source":"openai.com"},"google":{"list":[],"fetched":null,"error":"no page","source":"one.google.com"}},
         "providers":[{"kind":"claude","label":"Claude","paidAs":"subscription","cost":40,"perUse":0,"subscriptions":40,"share":0.8,"calls":900,"value":180},
                      {"kind":"openrouter","label":"OpenRouter","paidAs":"perUse","cost":10,"perUse":10,"subscriptions":0,"share":0.2,"calls":30,"value":10},
                      {"kind":"ollama","label":"Ollama","paidAs":"local","cost":0,"perUse":0,"subscriptions":0,"share":0,"calls":4,"value":0}],
         "perDay":[{"day":"2026-12-01","cost":25,"byProvider":{"claude":20,"openrouter":5}},{"day":"2026-12-02","cost":25,"byProvider":{"claude":20,"openrouter":5}}],
         "perPerson":[{"id":"alice","label":"Alice","cost":30,"share":0.6},{"id":"bob","label":"Bob","cost":20,"share":0.4}],
         "perTask":[{"id":"t1","label":"Build","cost":20,"share":0.4},{"id":"t2","label":"Fix","cost":10,"share":0.2},{"id":"t3","label":"Docs","cost":8,"share":0.16},
                    {"id":"t4","label":"Ops","cost":6,"share":0.12},{"id":"t5","label":"Test","cost":4,"share":0.08},{"id":"t6","label":"Plan","cost":2,"share":0.04},{"id":"t7","label":"Idle","cost":0,"share":0}],
         "otherAgents":[],
         "people":[],"kinds":[],"categories":[],"models":[],"top":[]\(extra)}
        """
        return try! JSONDecoder().decode(UsageSummary.self, from: Data(json.utf8))
    }

    func testOlderServerPendingWithoutVendorList() {
        let s = summary(#","plansPending":true"#)
        let waiting = UsageReport.waiting(s, actual: true)
        XCTAssertTrue(UsageReport.loading(s.providers![0], waiting: waiting))
        XCTAssertFalse(UsageReport.loading(s.providers![1], waiting: waiting))
        XCTAssertTrue(UsageReport.loadingRows(s, waiting: waiting).isEmpty)
        XCTAssertTrue(UsageReport.planNotes(s).isEmpty)
    }

    func testMoneyLikeTheWeb() {
        XCTAssertEqual(UsageReport.money(1234.4), "$1,234")
        XCTAssertEqual(UsageReport.money(42), "$42")
        XCTAssertEqual(UsageReport.money(4.5), "$4.50")
        XCTAssertEqual(UsageReport.pct(0.256), "26 %")
    }

    func testDecodesTheServerSummary() {
        let s = summary()
        XCTAssertEqual(s.total.paid, 50)
        XCTAssertEqual(s.providers?.map(\.kind), ["claude", "openrouter", "ollama"])
        XCTAssertEqual(s.perDay?.first?.byProvider["openrouter"], 5)
    }

    /// A server from before the split sends none of the new fields: the page still decodes and shows the total.
    func testOlderServerWithoutTheSplitStillDecodes() {
        let json = #"{"days":30,"total":{"cost":12,"paid":3,"calls":10}}"#
        let s = try! JSONDecoder().decode(UsageSummary.self, from: Data(json.utf8))
        XCTAssertNil(s.providers)
        XCTAssertTrue(UsageReport.tasks(s, all: false).isEmpty)
        XCTAssertTrue(UsageReport.people(s).isEmpty)
    }

    func testProviderBadgeAndCost() {
        let p = summary().providers!
        XCTAssertEqual(UsageReport.paidAs(p[0]), "Subscription")
        XCTAssertEqual(UsageReport.paidAs(p[1]), "Pay per use")
        XCTAssertEqual(UsageReport.paidAs(p[2]), "Local")
        XCTAssertEqual(UsageReport.cost(p[2]), "Free")
        XCTAssertEqual(UsageReport.cost(p[1]), "$10")
    }

    func testTasksShowFiveThenAllThatCost() {
        let s = summary()
        XCTAssertEqual(UsageReport.tasks(s, all: false).map(\.id), ["t1", "t2", "t3", "t4", "t5"])
        XCTAssertEqual(UsageReport.tasks(s, all: true).count, 6, "a task that cost nothing is left out")
    }

    func testPeopleOnlyForAnAdminWithSeveral() {
        var s = summary()
        XCTAssertEqual(UsageReport.people(s).count, 2)
        s.scope = "mine"
        XCTAssertTrue(UsageReport.people(s).isEmpty)
    }

    func testDayTextNamesTheSplit() {
        let s = summary()
        XCTAssertEqual(UsageReport.dayText(s.perDay![0], s), "12-01: $25 · Claude $20 · OpenRouter $5")
    }

    /// Pick plan: only the Claude accounts whose plan Anthropic does not say, and only for those who may set plans.
    func testPickPlanOnlyWhereEditable() {
        let s = summary()
        XCTAssertEqual(UsageReport.editable(s).map(\.id), ["a1"])
        var other = s
        other.feesEditable = false
        XCTAssertTrue(UsageReport.editable(other).isEmpty)
    }

    func testATaskRowOpensOnlyARealTask() {
        XCTAssertTrue(UsageReport.opens(.init(id: "t1", label: "Build", cost: 1, share: 0.1)))
        XCTAssertFalse(UsageReport.opens(.init(id: "demo:1", label: "Build", cost: 1, share: 0.1)))
    }

    func testMonthSteps() {
        XCTAssertEqual(UsageReport.shiftMonth("2026-01", -1), "2025-12")
        XCTAssertEqual(UsageReport.shiftMonth("2026-12", 1), "2027-01")
        XCTAssertEqual(UsageReport.shiftMonth("2026-06", 0), "2026-06")
    }

    func testNotesNameUnknownPlansOnlyWhenThere() {
        let s = summary()
        XCTAssertTrue(UsageReport.planUnknown(s, kind: "claude"))
        XCTAssertFalse(UsageReport.planUnknown(s, kind: "codex"))
        let notes = UsageReport.planNotes(s).joined(separator: " ")
        XCTAssertTrue(notes.contains("Pick it for each, so the page knows what you pay"))
        XCTAssertFalse(notes.contains("one.google.com"), "a vendor no row uses is not named")
        var known = s
        known.fees = known.fees?.map { var f = $0; f.plan = f.plan ?? "max_5x"; return f }
        XCTAssertTrue(UsageReport.planNotes(known).isEmpty, "all well: no note at all")
    }

    /// #1582: a price list older than 3 days comes back with `stale: true` and no error; its old prices still count, so
    /// the phone says from when they are, as the web does.
    func testStalePriceListIsNamedWithItsDate() {
        var s = summary()
        let at = 1_796_000_000_000.0
        s.plans?["openai"]?.stale = true
        s.plans?["openai"]?.fetched = at
        s.fees = s.fees?.map { var f = $0; f.plan = f.plan ?? "pro"; return f }
        let notes = UsageReport.planNotes(s)
        XCTAssertEqual(notes, ["Prices from \(UsageReport.dateText(at)), the pricing page could not be read (openai.com). OpenAI subscriptions count at the last known prices."])
    }

    func testStaleListOfAVendorNoRowUsesIsNotNamed() {
        var s = summary()
        s.plans?["google"] = .init(source: "one.google.com", fetched: 1, error: nil, stale: true)
        XCTAssertFalse(UsageReport.planNotes(s).joined().contains("one.google.com"))
    }

    /// Who worked when: a server that sends tokens per person and day gets the strip; one without keeps the share rows.
    func testWhoWhenOnlyWithTokensPerPerson() {
        var s = summary()
        XCTAssertFalse(UsageReport.whoWhen(s))
        s.perDay = [
            .init(day: "2026-12-01", cost: 25, byProvider: ["claude": 25], byPerson: ["alice": 20, "bob": 5], tokensByPerson: ["alice": 400_000, "bob": 1_600]),
            .init(day: "2026-12-02", cost: 0, byProvider: [:], byPerson: [:], tokensByPerson: ["bob": 100_000]),
        ]
        s.perPerson?[0].tokens = 400_000
        XCTAssertTrue(UsageReport.whoWhen(s))
        s.scope = "mine"
        XCTAssertFalse(UsageReport.whoWhen(s))
    }

    func testStripNumbersLikeTheWeb() {
        XCTAssertEqual(UsageReport.tokens(950), "950")
        XCTAssertEqual(UsageReport.tokens(1_234), "1.2K")
        XCTAssertEqual(UsageReport.tokens(12_345), "12K")
        XCTAssertEqual(UsageReport.tokens(3_400_000), "3.4M")
        XCTAssertEqual(UsageReport.tokens(999_960), "1M")
        XCTAssertEqual(UsageReport.tokens(2_000_000), "2M")
        // One scale for everyone: the biggest day is full, a tiny day still shows (18 %), an empty day nothing.
        XCTAssertEqual(UsageReport.level(400, max: 400), 1, accuracy: 1e-9)
        XCTAssertEqual(UsageReport.level(100, max: 400), 0.59, accuracy: 1e-9)
        XCTAssertEqual(UsageReport.level(0, max: 400), 0)
        XCTAssertGreaterThan(UsageReport.level(1, max: 1e9), 0.18)
        // The web's colour for a person without one of their own (web/team.ts), theirs when people.json has one.
        XCTAssertEqual(UsageReport.personHex("alice", own: nil), "#6366f1")
        XCTAssertEqual(UsageReport.personHex("jakob", own: nil), "#ef4444")
        XCTAssertEqual(UsageReport.personHex("alice", own: "#123456"), "#123456")
    }

    func testCellAndRowReadOut() {
        var s = summary()
        s.perDay = [
            .init(day: "2026-12-01", cost: 25, byProvider: ["claude": 25], byPerson: ["alice": 20], tokensByPerson: ["alice": 12_345]),
            .init(day: "2026-12-02", cost: 0, byProvider: [:], byPerson: [:], tokensByPerson: [:]),
        ]
        let alice = UsageSummary.Share(id: "alice", label: "Alice", cost: 20, share: 0.4, tokens: 12_345)
        XCTAssertTrue(UsageReport.cellText(s.perDay![0], alice).hasSuffix("· Alice: 12K tokens · $20 at API prices"))
        XCTAssertTrue(UsageReport.cellText(s.perDay![1], alice).hasSuffix("· Alice: nothing"))
        XCTAssertEqual(UsageReport.activeDays(s, "alice"), 1)
        XCTAssertEqual(UsageReport.tokenMax(s), 12_345)
        XCTAssertTrue(UsageReport.personText(s, alice).contains("on 1 of 2 days · $20 at API prices, 40 % of the work"))
    }

    /// Plans still being read (server `plansLoading`): those rows, and a row for a vendor without one yet, show as
    /// loading; their notes wait; List price needs no plans.
    func testPlansStillBeingReadShowAsLoading() {
        let s = summary(#","plansLoading":["claude","google"]"#)
        let waiting = UsageReport.waiting(s, actual: true)
        XCTAssertEqual(waiting, ["claude", "google"])
        XCTAssertTrue(UsageReport.loading(s.providers![0], waiting: waiting))
        XCTAssertFalse(UsageReport.loading(s.providers![1], waiting: waiting))
        XCTAssertEqual(UsageReport.loadingRows(s, waiting: waiting).map(\.kind), ["antigravity"])
        XCTAssertTrue(UsageReport.waiting(s, actual: false).isEmpty)
        XCTAssertFalse(UsageReport.planNotes(s).joined().contains("Anthropic doesn't tell"))
        XCTAssertFalse(UsageReport.planNotes(s).joined().contains("one.google.com"))
    }
}
