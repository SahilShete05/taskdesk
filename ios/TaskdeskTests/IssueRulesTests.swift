import XCTest
@testable import Taskdesk

/// The To-dos tab's rules follow the web (web/issues.ts laneOf, dropInto, shownFor, dueSections; web/issues.test.ts).
final class IssueRulesTests: XCTestCase {
    private func issue(_ id: String, _ status: String, _ assignee: String?, order: Double = 0, at: Double = 0, due: String? = nil, doneAt: Double? = nil, priority: Int = 0, text: String? = nil, updatedAt: Double? = nil) -> Issue {
        Issue(id: id, key: id.uppercased(), text: text ?? id, status: status, priority: priority, labels: [], assignee: assignee, creator: "me", due: due, order: order, doneAt: doneAt, at: at, updatedAt: updatedAt ?? at)
    }

    func testLaneOf() {
        XCTAssertEqual(IssueRules.lane(issue("a", "done", "me")), .done)
        XCTAssertEqual(IssueRules.lane(issue("b", "canceled", nil)), .done)
        XCTAssertEqual(IssueRules.lane(issue("d", "todo", nil)), .backlog)
        XCTAssertEqual(IssueRules.lane(issue("e", "backlog", "me")), .people)
        XCTAssertEqual(IssueRules.lane(issue("f", "review", "bob")), .people)
    }

    /// web/issues.test.ts: Mine · Everyone (only with several people), never what agents do; simple counts what nobody
    /// does yet as mine; the old Agents filter reads as Mine; the style is simple unless advanced.
    func testWhoAndStyle() {
        let items = [issue("a", "todo", "me"), issue("b", "progress", "agent"), issue("c", "backlog", nil), issue("d", "todo", "bob")]
        let ids = { (who: IssueRules.Who, team: Bool, simple: Bool) in items.filter { IssueRules.shown($0, who: who, me: "me", team: team, simple: simple) }.map(\.id).joined() }
        XCTAssertEqual(ids(.mine, true, false), "a")
        XCTAssertEqual(ids(.mine, true, true), "ac", "simple: what nobody does yet counts as mine")
        XCTAssertEqual(ids(.all, true, false), "acd", "never what agents do")
        XCTAssertEqual(ids(.mine, false, false), "acd", "alone: everything but the agents' issues")
        XCTAssertFalse(IssueRules.forPeople(issue("x", "todo", "agent")))
        XCTAssertEqual(IssueRules.cleanWho("agents"), .mine)
        XCTAssertEqual(IssueRules.cleanWho(nil), .mine)
        XCTAssertEqual(IssueRules.cleanWho("all"), .all)
        XCTAssertFalse(IssueRules.whoShown(people: 1))
        XCTAssertTrue(IssueRules.whoShown(people: 2))
        XCTAssertEqual(IssueRules.Lane.allCases, [.backlog, .people, .done])
        XCTAssertTrue(IssueRules.simpleStyle(nil))
        XCTAssertTrue(IssueRules.simpleStyle("junk"))
        XCTAssertFalse(IssueRules.simpleStyle("advanced"))
        XCTAssertFalse(IssueRules.othersShown([issue("a", "todo", "me"), issue("c", "todo", nil)], me: "me"))
        XCTAssertTrue(IssueRules.othersShown([issue("a", "todo", "me"), issue("d", "todo", "bob")], me: "me"))
    }

    /// web/issues.test.ts "simple sections": open ones by due date, soonest first, empty sections left out.
    func testDueSections() {
        var c = DateComponents(); c.year = 2026; c.month = 12; c.day = 15; c.hour = 12
        let now = Calendar.current.date(from: c)!
        let secs = IssueRules.dueSections([issue("late", "todo", "me", due: "2026-12-10"), issue("today", "todo", "me", due: "2026-12-15"),
                                           issue("fri", "todo", "me", due: "2026-12-18"), issue("wed", "todo", "me", due: "2026-12-16"),
                                           issue("jan", "todo", "me", due: "2027-01-20"), issue("none", "todo", "me"),
                                           issue("done", "done", "me", due: "2026-12-15")], now: now)
        XCTAssertEqual(secs.map { "\($0.bucket):\($0.items.map(\.id).joined(separator: ","))" },
                       ["Overdue:late", "Today:today", "Next 7 days:wed,fri", "Later:jan", "No date:none"])
        XCTAssertEqual(IssueRules.dueSections([issue("x", "todo", "me")], now: now).map(\.bucket), ["No date"])
    }

    func testOrderInLanes() {
        let all = [issue("p1", "todo", "me", order: -1, at: 5), issue("p2", "todo", "me", due: "2026-12-09"), issue("p3", "todo", "me", due: "2026-12-08"),
                   issue("b1", "backlog", nil, order: -2, at: 1), issue("b2", "backlog", nil, order: -2, at: 9), issue("b3", "backlog", nil, order: 0, at: 99),
                   issue("d1", "done", "me", at: 1, doneAt: 10), issue("d2", "done", "me", at: 1, doneAt: 20)]
        XCTAssertEqual(IssueRules.inLane(.people, all, order: .due).map(\.id), ["p3", "p2", "p1"])
        // No priority and no due date: last updated first (web/issues.ts TIE_BREAKERS: priority, due date, last updated).
        XCTAssertEqual(IssueRules.inLane(.backlog, all).map(\.id), ["b3", "b2", "b1"])
        XCTAssertEqual(IssueRules.inLane(.done, all).map(\.id), ["d2", "d1"])
    }

    /// The same lane as web/issues.ts's test (server/issues.test.ts): every ordering.
    func testOrderings() {
        let lane = [issue("a", "todo", "me", order: 2, at: 10, due: "2026-12-20", priority: 3, text: "banana", updatedAt: 50),
                    issue("b", "todo", "me", order: 3, at: 30, priority: 1, text: "Apple", updatedAt: 20),
                    issue("c", "todo", "me", order: 1, at: 20, due: "2026-12-12", priority: 0, text: "cherry", updatedAt: 40)]
        let by = { (o: IssueRules.OrderBy) in IssueRules.inLane(.people, lane, order: o).map(\.id).joined() }
        XCTAssertEqual(by(.priority), "bac")
        XCTAssertEqual(IssueRules.inLane(.people, lane).map(\.id).joined(), "bac", "priority is the default")
        XCTAssertEqual(by(.manual), "cab")
        XCTAssertEqual(by(.due), "cab")
        XCTAssertEqual(by(.created), "bca")
        XCTAssertEqual(by(.updated), "acb")
        XCTAssertEqual(by(.title), "bac")
    }

    func testRecentDone() {
        let now = 100 * 86_400_000.0
        XCTAssertTrue(IssueRules.recentDone(issue("a", "done", nil, doneAt: now - 13 * 86_400_000), now: now))
        XCTAssertFalse(IssueRules.recentDone(issue("b", "done", nil, doneAt: now - 15 * 86_400_000), now: now))
    }

    func testMoveIntoYourLane() {
        let f = IssueRules.moveInto(.people, issue("a", "backlog", nil), me: "me")
        XCTAssertEqual(f["status"] as? String, "todo")
        XCTAssertEqual(f["assignee"] as? String, "me")
        let g = IssueRules.moveInto(.people, issue("b", "review", "bob"), me: "me")
        XCTAssertEqual(g["status"] as? String, "review")
        XCTAssertEqual(g["assignee"] as? String, "bob")
        XCTAssertTrue(IssueRules.moveInto(.backlog, issue("c", "todo", "me"), me: "me")["assignee"] is NSNull)
    }

    /// web/issues.cases.json: the Display rules (ordering, grouping, defaults, 14 days), shared with the web and Android.
    func testSharedDisplayCases() throws {
        let url = try XCTUnwrap(Bundle(for: IssueRulesTests.self).url(forResource: "issues.cases", withExtension: "json"))
        let root = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        func rowsOf(_ a: Any?) throws -> [Issue] { try XCTUnwrap(a as? [[String: Any]]).map { r in
            Issue(id: r["n"] as! String, key: r["n"] as! String, text: r["text"] as! String, status: r["status"] as! String, priority: r["priority"] as! Int,
                  labels: r["labels"] as! [String], group: r["group"] as? String, assignee: r["assignee"] as? String, creator: "me", due: r["due"] as? String,
                  order: (r["order"] as! NSNumber).doubleValue, doneAt: nil, at: (r["at"] as! NSNumber).doubleValue, updatedAt: (r["updatedAt"] as! NSNumber).doubleValue)
        } }
        let rows = try rowsOf(root["rows"])
        for c in try XCTUnwrap(root["moves"] as? [[String: Any]]) {
            let by = try XCTUnwrap(IssueRules.GroupBy(rawValue: c["by"] as! String))
            let to = c["to"] as! String
            let fields = IssueRules.moveFields(rows[0], by: by, from: c["from"] as! String, to: to, name: c["name"] as? String ?? to,
                                               me: "me", rows: [], before: nil, order: .priority)
            XCTAssertEqual(fields as NSDictionary, c["expect"] as! NSDictionary)
        }
        let move = IssueRules.moveFields(rows[0], by: .none, from: "", to: "", name: "", me: "me",
                                         rows: [rows[2], rows[4]], before: "e", order: .manual)
        XCTAssertEqual(move["order"] as? Double, 2.5)
        XCTAssertEqual(IssueRules.previousFields(rows[0], keys: Set(move.keys))["order"] as? Double, 2.0)
        XCTAssertEqual(Set(IssueRules.previousFields(rows[0], keys: ["due"]).keys), ["due", "remind"])
        for c in try XCTUnwrap(root["ordering"] as? [[String: Any]]) {
            let o = try XCTUnwrap(IssueRules.OrderBy(rawValue: c["order"] as! String))
            XCTAssertEqual(rows.sorted(by: IssueRules.sorter(o, desc: c["dir"] as? String == "desc")).map(\.id).joined(), c["expect"] as? String, "\(c)")
        }
        let due = try XCTUnwrap(root["dueOrdering"] as? [String: Any])
        let dueRows = try rowsOf(due["rows"])
        for c in try XCTUnwrap(due["ordering"] as? [[String: Any]]) {
            let o = try XCTUnwrap(IssueRules.OrderBy(rawValue: c["order"] as! String))
            XCTAssertEqual(dueRows.sorted(by: IssueRules.sorter(o, desc: c["dir"] as? String == "desc")).map(\.id).joined(), c["expect"] as? String, "due times \(c)")
        }
        let x = try XCTUnwrap(root["ctx"] as? [String: Any])
        let ctx = IssueRules.GroupCtx(me: x["me"] as! String, people: x["people"] as! [String], groups: x["groups"] as! [String], labels: x["labels"] as! [String])
        let cmp = IssueRules.sorter(try XCTUnwrap(IssueRules.OrderBy(rawValue: root["groupingOrder"] as! String)))
        for c in try XCTUnwrap(root["grouping"] as? [[String: Any]]) {
            let by = try XCTUnwrap(IssueRules.GroupBy(rawValue: c["by"] as! String))
            let got = IssueRules.groupIssues(rows, by, ctx, cmp, empty: c["empty"] as? Bool ?? false)
                .map { "\($0.key == IssueRules.noLabel ? "-" : $0.key):\($0.items.map(\.id).joined())" }
            XCTAssertEqual(got, c["expect"] as? [String], "\(c)")
        }
        let names = try XCTUnwrap(root["names"] as? [String: Any])
        let named = (names["titles"] as! [String]).enumerated().map { k, t in issue("n\(k)", "todo", nil, text: t) }
        XCTAssertEqual(named.sorted(by: IssueRules.sorter(.title)).map(\.text), names["titleOrder"] as? [String], "titles A to Z")
        let labelCtx = IssueRules.GroupCtx(me: "", people: [], groups: [], labels: names["labels"] as! [String])
        let labelKeys = IssueRules.groupIssues([], .label, labelCtx, cmp, empty: true).map { $0.key == IssueRules.noLabel ? "-" : $0.key }
        XCTAssertEqual(labelKeys, names["labelOrder"] as? [String], "label groups A to Z")
        let d = try XCTUnwrap(root["defaults"] as? [String: Any])
        XCTAssertEqual(IssueRules.GroupBy.defaultFor(board: false).rawValue, d["list"] as? String)
        XCTAssertEqual(IssueRules.GroupBy.defaultFor(board: true).rawValue, d["board"] as? String)
        XCTAssertEqual(IssueRules.GroupBy.forLayout(board: true).contains(.none), d["boardHasNone"] as? Bool)
        let r = try XCTUnwrap(root["recent"] as? [String: Any])
        let now = (r["now"] as! NSNumber).doubleValue
        for c in try XCTUnwrap(r["cases"] as? [[String: Any]]) {
            let i = issue("x", c["status"] as! String, nil, doneAt: now - (c["doneAgoDays"] as! NSNumber).doubleValue * 86_400_000)
            XCTAssertEqual(IssueRules.recentEnough(i, now: now), c["shown"] as? Bool, "\(c)")
        }
        let lanes = try XCTUnwrap(root["lanes"] as? [String: Any])
        for c in try XCTUnwrap(lanes["cases"] as? [[String: Any]]) {
            let who = IssueRules.cleanWho(c["who"] as? String), team = c["team"] as! Bool
            XCTAssertEqual(IssueRules.boardLanes(who: who, team: team).map(\.rawValue), c["lanes"] as? [String], "lanes \(c)")
            XCTAssertEqual(IssueRules.peopleLaneName(who: who, team: team), c["people"] as? String, "people's lane \(c)")
        }
        let mg = try XCTUnwrap(root["mineGroups"] as? [String: Any])
        let mgNow = (mg["now"] as! NSNumber).doubleValue
        let mgRows = try XCTUnwrap(mg["rows"] as? [[String: Any]]).enumerated().map { k, r in
            Issue(id: "m\(k)", key: "M\(k)", text: "m\(k)", status: r["status"] as! String, priority: 0, labels: [], group: r["group"] as? String,
                  assignee: r["assignee"] as? String, creator: "me", due: nil, order: 0, doneAt: mgNow - (r["doneAgoDays"] as! NSNumber).doubleValue * 86_400_000, at: 0, updatedAt: 0)
        }
        for c in try XCTUnwrap(mg["cases"] as? [[String: Any]]) {
            let window = (c["windowDays"] as? NSNumber).map { $0.doubleValue * 86_400_000 } ?? .infinity
            let ids = IssueRules.mineGroupIds(mgRows, who: IssueRules.cleanWho(c["who"] as? String), me: mg["me"] as! String, team: c["team"] as! Bool,
                                              simple: c["simple"] as! Bool, now: mgNow, windowMs: window)
            XCTAssertEqual(ids.map { $0.sorted() }, c["expect"] as? [String], "group chips \(c)")
        }
    }
}
