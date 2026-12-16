package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.Issue
import dev.taskdesk.mobile.api.IssueList
import dev.taskdesk.mobile.api.json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.double
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** The Issues tab's rules, with the cases of server/issues.test.ts for the shared ones (web/issues.ts). */
class IssueRulesTest {
    private fun i(key: String, status: String = "todo", assignee: String? = null, priority: Int = 0, order: Double = 0.0, at: Double = 1.0,
                  due: String? = null, doneAt: Double? = null, updatedAt: Double = at, labels: List<String> = emptyList(), notes: String? = null,
                  group: String? = null, creator: String = "ann", text: String = key) =
        Issue(id = key, key = key, text = text, status = status, assignee = assignee, priority = priority, order = order, at = at, due = due,
            doneAt = doneAt, updatedAt = updatedAt, labels = labels, notes = notes, group = group, creator = creator)

    @Test fun lanes() {
        // server/issues.test.ts
        assertEquals(IssueRules.Lane.BACKLOG, IssueRules.laneOf("backlog", null))
        assertEquals(IssueRules.Lane.PEOPLE, IssueRules.laneOf("backlog", "ann"))
        assertEquals(IssueRules.Lane.BACKLOG, IssueRules.laneOf("todo", null))
        // No agents' lane any more (web/issues.ts laneOf).
        assertEquals(IssueRules.Lane.PEOPLE, IssueRules.laneOf("review", "agent"))
        assertEquals(IssueRules.Lane.DONE, IssueRules.laneOf("canceled", "agent"))
        assertEquals(IssueRules.Lane.DONE, IssueRules.laneOf("done", null))
        assertEquals(IssueRules.Lane.BACKLOG, IssueRules.laneOf("progress", ""))
    }

    @Test fun byPriority() {
        // server/issues.test.ts: urgent first, then the manual order, none last.
        val list = listOf(i("none", priority = 0), i("low", priority = 4), i("urgent-late", priority = 1, order = 5.0), i("urgent-early", priority = 1, order = -5.0))
        assertEquals(listOf("urgent-early", "urgent-late", "low", "none"), list.sortedWith(IssueRules.byPriority).map { it.key })
        // Same priority and order: newest first.
        assertEquals(listOf("new", "old"), listOf(i("old", at = 1.0), i("new", at = 2.0)).sortedWith(IssueRules.byPriority).map { it.key })
    }

    @Test fun laneOrder() {
        val all = listOf(
            i("b2", "backlog", order = 2.0), i("b1", "backlog", order = 1.0),
            i("p-nodue", "todo", "ann", at = 9.0), i("p-late", "todo", "ann", due = "2026-12-20"), i("p-soon", "progress", "bob", due = "2026-12-08T10:00"),
            i("d-old", "done", doneAt = 10.0), i("d-new", "canceled", doneAt = 20.0), i("d-upd", "done", updatedAt = 15.0),
        )
        assertEquals(listOf("b1", "b2"), IssueRules.lane(all, IssueRules.Lane.BACKLOG).map { it.key })
        assertEquals(listOf("p-soon", "p-late", "p-nodue"), IssueRules.lane(all, IssueRules.Lane.PEOPLE, IssueRules.OrderBy.DUE).map { it.key })
        assertEquals(listOf("d-new", "d-upd", "d-old"), IssueRules.lane(all, IssueRules.Lane.DONE).map { it.key })
    }

    @Test fun orderings() {
        // The same lane as server/issues.test.ts (web/issues.ts sorter) and the iPhone's IssueRulesTests.
        val lane = listOf(
            i("a", "todo", "me", priority = 3, order = 2.0, at = 10.0, due = "2026-12-20", updatedAt = 50.0, text = "banana"),
            i("b", "todo", "me", priority = 1, order = 3.0, at = 30.0, updatedAt = 20.0, text = "Apple"),
            i("c", "todo", "me", priority = 0, order = 1.0, at = 20.0, due = "2026-12-12", updatedAt = 40.0, text = "cherry"),
        )
        fun by(o: IssueRules.OrderBy) = IssueRules.lane(lane, IssueRules.Lane.PEOPLE, o).joinToString("") { it.key }
        assertEquals("bac", IssueRules.lane(lane, IssueRules.Lane.PEOPLE).joinToString("") { it.key })
        assertEquals("bac", by(IssueRules.OrderBy.PRIORITY))
        assertEquals("cab", by(IssueRules.OrderBy.MANUAL))
        assertEquals("cab", by(IssueRules.OrderBy.DUE))
        assertEquals("bca", by(IssueRules.OrderBy.CREATED))
        assertEquals("acb", by(IssueRules.OrderBy.UPDATED))
        assertEquals("bac", by(IssueRules.OrderBy.TITLE))
    }

    @Test fun recentDone() {
        val now = 100 * 86_400_000.0
        assertTrue(IssueRules.recentDone(i("x", "done", doneAt = now - 13 * 86_400_000.0), now))
        assertFalse(IssueRules.recentDone(i("x", "done", doneAt = now - 15 * 86_400_000.0), now))
        // Without doneAt the last change counts.
        assertTrue(IssueRules.recentDone(i("x", "done", updatedAt = now - 1000), now))
    }

    @Test fun sections() {
        val all = listOf(i("t", "todo"), i("p2", "progress", priority = 3), i("p1", "progress", priority = 1), i("d1", "done", doneAt = 1.0), i("d2", "done", doneAt = 2.0), i("r", "review"))
        val s = IssueRules.groupIssues(all, IssueRules.GroupBy.STATUS, IssueRules.GroupCtx("me", emptyList(), emptyList(), emptyList()), IssueRules.sorter(IssueRules.OrderBy.PRIORITY))
        assertEquals(listOf("progress", "review", "todo", "done"), s.map { it.first })
        assertEquals(listOf("p1", "p2"), s[0].second.map { it.key })
        assertEquals(listOf("d2", "d1"), s[3].second.map { it.key })
    }

    /** web/issues.cases.json: the Display rules, shared with the web and the iPhone. */
    @Test fun sharedDisplayCases() {
        val root = json.parseToJsonElement(javaClass.classLoader!!.getResource("issues.cases.json")!!.readText()).jsonObject
        fun JsonElement?.str() = (this as? JsonPrimitive)?.takeIf { it.isString }?.content
        fun rowsOf(a: JsonElement) = a.jsonArray.map { r ->
            val o = r.jsonObject
            i(o["n"].str()!!, status = o["status"].str()!!, assignee = o["assignee"].str(), priority = o["priority"]!!.jsonPrimitive.int,
                order = o["order"]!!.jsonPrimitive.double, at = o["at"]!!.jsonPrimitive.double, updatedAt = o["updatedAt"]!!.jsonPrimitive.double,
                due = o["due"].str(), labels = o["labels"]!!.jsonArray.map { it.jsonPrimitive.content }, group = o["group"].str(), text = o["text"].str()!!)
        }
        val rows = rowsOf(root["rows"]!!)
        fun order(id: String) = IssueRules.OrderBy.entries.first { it.name.lowercase() == id }
        fun group(id: String) = IssueRules.GroupBy.entries.first { it.name.lowercase() == id }
        for (c in root["moves"]!!.jsonArray.map { it.jsonObject }) {
            val to = c["to"].str()!!
            val fields = IssueRules.moveFields(rows.first(), group(c["by"].str()!!), c["from"].str()!!, to,
                c["name"].str() ?: to, "me", emptyList(), null, IssueRules.OrderBy.PRIORITY)
            val expected = c["expect"]!!.jsonObject.mapValues { (_, v) ->
                when (v) {
                    is JsonArray -> v.map { it.str() }
                    kotlinx.serialization.json.JsonNull -> null
                    else -> v.str() ?: v.jsonPrimitive.int
                }
            }
            assertEquals(expected, fields)
        }
        val move = IssueRules.moveFields(rows.first(), IssueRules.GroupBy.NONE, "", "", "", "me",
            listOf(rows[2], rows[4]), "e", IssueRules.OrderBy.MANUAL)
        assertEquals(2.5, move["order"])
        assertEquals(mapOf("order" to 2.0), IssueRules.previousFields(rows.first(), move.keys))
        assertEquals(setOf("due", "remind"), IssueRules.previousFields(rows.first(), setOf("due")).keys)
        for (c in root["ordering"]!!.jsonArray.map { it.jsonObject }) {
            val got = rows.sortedWith(IssueRules.sorter(order(c["order"].str()!!), c["dir"].str() == "desc")).joinToString("") { it.key }
            assertEquals("${c["order"]} ${c["dir"]}", c["expect"].str(), got)
        }
        val due = root["dueOrdering"]!!.jsonObject
        val dueRows = rowsOf(due["rows"]!!)
        for (c in due["ordering"]!!.jsonArray.map { it.jsonObject }) {
            val got = dueRows.sortedWith(IssueRules.sorter(order(c["order"].str()!!), c["dir"].str() == "desc")).joinToString("") { it.key }
            assertEquals("due times ${c["order"]} ${c["dir"]}", c["expect"].str(), got)
        }
        val ctx = root["ctx"]!!.jsonObject.let { x ->
            fun list(k: String) = x[k]!!.jsonArray.map { it.jsonPrimitive.content }
            IssueRules.GroupCtx(x["me"].str()!!, list("people"), list("groups"), list("labels"))
        }
        val cmp = IssueRules.sorter(order(root["groupingOrder"].str()!!))
        for (c in root["grouping"]!!.jsonArray.map { it.jsonObject }) {
            val empty = (c["empty"] as? JsonPrimitive)?.booleanOrNull == true
            val got = IssueRules.groupIssues(rows, group(c["by"].str()!!), ctx, cmp, empty)
                .map { (k, items) -> "${if (k == IssueRules.NO_LABEL) "-" else k}:${items.joinToString("") { it.key }}" }
            assertEquals("${c["by"]}", c["expect"]!!.jsonArray.map { it.jsonPrimitive.content }, got)
        }
        val names = root["names"]!!.jsonObject
        fun strs(k: String) = names[k]!!.jsonArray.map { it.jsonPrimitive.content }
        val named = strs("titles").mapIndexed { k, t -> i("n$k", text = t) }
        assertEquals("titles A to Z", strs("titleOrder"), named.sortedWith(IssueRules.sorter(IssueRules.OrderBy.TITLE)).map { it.text })
        val labelCtx = IssueRules.GroupCtx("", emptyList(), emptyList(), strs("labels"))
        val labelKeys = IssueRules.groupIssues(emptyList(), IssueRules.GroupBy.LABEL, labelCtx, cmp, true).map { (k, _) -> if (k == IssueRules.NO_LABEL) "-" else k }
        assertEquals("label groups A to Z", strs("labelOrder"), labelKeys)
        val d = root["defaults"]!!.jsonObject
        assertEquals(d["list"].str(), IssueRules.GroupBy.default(false).name.lowercase())
        assertEquals(d["board"].str(), IssueRules.GroupBy.default(true).name.lowercase())
        assertEquals(d["boardHasNone"]!!.jsonPrimitive.boolean, IssueRules.GroupBy.NONE in IssueRules.GroupBy.forLayout(true))
        val r = root["recent"]!!.jsonObject
        val now = r["now"]!!.jsonPrimitive.double
        for (c in r["cases"]!!.jsonArray.map { it.jsonObject }) {
            val x = i("x", status = c["status"].str()!!, doneAt = now - c["doneAgoDays"]!!.jsonPrimitive.double * 86_400_000)
            assertEquals("$c", c["shown"]!!.jsonPrimitive.boolean, IssueRules.recentEnough(x, now))
        }
        for (c in root["lanes"]!!.jsonObject["cases"]!!.jsonArray.map { it.jsonObject }) {
            val who = IssueRules.Who.of(c["who"].str()!!.uppercase())
            val team = c["team"]!!.jsonPrimitive.boolean
            assertEquals("lanes $c", c["lanes"]!!.jsonArray.map { it.jsonPrimitive.content }, IssueRules.boardLanes(who, team).map { it.name.lowercase() })
            assertEquals("people's lane $c", c["people"].str(), IssueRules.peopleLaneName(who, team))
        }
        val mg = root["mineGroups"]!!.jsonObject
        val mgNow = mg["now"]!!.jsonPrimitive.double
        val mgRows = mg["rows"]!!.jsonArray.mapIndexed { k, r ->
            val o = r.jsonObject
            i("m$k", status = o["status"].str()!!, assignee = o["assignee"].str(), group = o["group"].str(), doneAt = mgNow - o["doneAgoDays"]!!.jsonPrimitive.double * 86_400_000)
        }
        for (c in mg["cases"]!!.jsonArray.map { it.jsonObject }) {
            val window = (c["windowDays"] as? JsonPrimitive)?.doubleOrNull?.let { it * 86_400_000 } ?: Double.POSITIVE_INFINITY
            val ids = IssueRules.mineGroupIds(mgRows, IssueRules.Who.of(c["who"].str()!!.uppercase()), mg["me"].str()!!, c["team"]!!.jsonPrimitive.boolean,
                c["simple"]!!.jsonPrimitive.boolean, mgNow, window)
            val expect = (c["expect"] as? JsonArray)?.map { it.jsonPrimitive.content }
            assertEquals("group chips $c", expect, ids?.sorted())
        }
    }

    @Test fun search() {
        // server/issues.test.ts
        assertTrue(IssueRules.matches(i("TD-3", text = "Ship the board", labels = listOf("ui")), "td-3 board"))
        assertFalse(IssueRules.matches(i("TD-3", text = "Ship the board", labels = listOf("ui")), "board api"))
        assertTrue(IssueRules.matches(i("TD-3", text = "Ship", notes = "Needs the API key"), "api  KEY"))
        assertTrue(IssueRules.matches(i("TD-3", labels = listOf("bug")), "BUG"))
        assertTrue(IssueRules.matches(i("TD-3"), "   "))
    }

    @Test fun filter() {
        val all = listOf(
            i("mine", "todo", "me", group = "g1"), i("made", "backlog", null, creator = "me"), i("ann", "todo", "ann", group = "g1"),
            i("agent", "progress", "agent", group = "g2", text = "Rate limit"),
        )
        fun keys(who: IssueRules.Who, group: String? = null, q: String = "", team: Boolean = true, simple: Boolean = false) =
            IssueRules.filter(all, who, group, q, "me", team, simple).map { it.key }
        // What agents do never shows (web/issues.ts forPeople).
        assertFalse(IssueRules.forPeople(all[3]))
        // Mine: what I do; the simple list also what nobody does yet.
        assertEquals(listOf("mine"), keys(IssueRules.Who.MINE))
        assertEquals(listOf("mine", "made"), keys(IssueRules.Who.MINE, simple = true))
        assertEquals(listOf("mine", "made", "ann"), keys(IssueRules.Who.ALL))
        assertEquals(listOf("mine", "ann"), keys(IssueRules.Who.ALL, "g1"))
        assertEquals(emptyList<String>(), keys(IssueRules.Who.ALL, q = "rate"))
        // Alone on the server: everything people do, whatever the saved filter.
        assertEquals(listOf("mine", "made", "ann"), keys(IssueRules.Who.MINE, team = false))
    }

    @Test fun whoAndStyle() {
        // web/issues.ts whoShown, cleanWho, todoStyleOf.
        assertFalse(IssueRules.whoShown(1))
        assertTrue(IssueRules.whoShown(2))
        assertEquals(IssueRules.Who.MINE, IssueRules.Who.of(null))
        assertEquals(IssueRules.Who.MINE, IssueRules.Who.of("AGENTS"))
        assertEquals(IssueRules.Who.ALL, IssueRules.Who.of("ALL"))
        assertEquals(listOf("Mine", "Everyone"), IssueRules.Who.entries.map { it.label })
        assertTrue(IssueRules.simpleStyle(null))
        assertTrue(IssueRules.simpleStyle("simple"))
        assertFalse(IssueRules.simpleStyle("advanced"))
    }

    @Test fun dueSections() {
        // The same case as the iPhone's IssueRulesTests.testDueSections (web/issues.ts dueSections).
        val now = java.time.LocalDateTime.of(2026, 12, 15, 12, 0)
        val items = listOf(
            i("none", at = 5.0), i("jan", due = "2027-01-20"), i("fri", due = "2026-12-18"), i("wed", due = "2026-12-16"),
            i("today", due = "2026-12-15T18:00"), i("late", due = "2026-12-10"), i("shut", "done", due = "2026-12-10"),
        )
        val secs = IssueRules.dueSections(items, now)
        assertEquals(
            listOf("Overdue:late", "Today:today", "Next 7 days:wed,fri", "Later:jan", "No date:none"),
            secs.map { (b, rows) -> b + ":" + rows.joinToString(",") { it.key } },
        )
        assertTrue(IssueRules.dueSections(emptyList(), now).isEmpty())
    }

    @Test fun othersShown() {
        assertFalse(IssueRules.othersShown(listOf(i("a", assignee = "me"), i("b")), "me"))
        assertTrue(IssueRules.othersShown(listOf(i("a", assignee = "me"), i("b", assignee = "ann")), "me"))
    }

    @Test fun newIssue() {
        // Like the web's quick add: no group and no labels → tidy.
        val quick = IssueRules.newIssueBody(" Fix it ", "", "backlog", 0, null, null, emptyList())
        assertEquals(true, quick["tidy"])
        assertEquals("Fix it", quick["title"])
        assertFalse("notes" in quick)
        val filed = IssueRules.newIssueBody("Fix it", "why", "todo", 2, "me", "g1", emptyList())
        assertFalse("tidy" in filed)
        assertEquals("g1", filed["group"])
        assertFalse("tidy" in IssueRules.newIssueBody("Fix it", "", "todo", 2, null, null, listOf("bug")))
        // To-dos are things people do: "agent" is never sent.
        assertNull(IssueRules.newIssueBody("Fix it", "", "progress", 0, "agent", null, emptyList())["assignee"])
    }

    @Test fun names() {
        assertEquals("Doing", IssueRules.name("progress"))
        assertEquals("Urgent", IssueRules.priorityName(1))
        assertEquals("No priority", IssueRules.priorityName(9))
        val people = listOf(dev.taskdesk.mobile.api.IssuePerson("me", "Tim"), dev.taskdesk.mobile.api.IssuePerson("ann", "Ann"))
        assertEquals("You", IssueRules.assigneeName("me", "me", people))
        assertEquals("Ann", IssueRules.assigneeName("ann", "me", people))
        assertEquals("Nobody yet", IssueRules.assigneeName(null, "me", people))
    }

    @Test fun parsesTheServerList() {
        // GET /api/issues with fields the app does not read (activity, ext, aliases).
        val text = """{"issues":[{"id":"a1","key":"TD-1","aliases":["I-1"],"text":"Ship","status":"progress","priority":2,"labels":["ui"],"group":"g1",
            "assignee":"agent","creator":"me","agentTask":"deadbeef","order":-1,"activity":[{"at":1,"by":"me","what":"made"}],"ext":{"linear":"LIN-1"},"at":5,"updatedAt":6}],
            "groups":[{"id":"g1","name":"Taskdesk","color":"#2b6cb0","key":"TD","owner":"me","shared":true}],"labels":[{"name":"ui","color":"#8b5cf6"}],
            "people":[{"id":"me","name":"You"}],"me":"me"}"""
        val l = json.decodeFromString(IssueList.serializer(), text)
        assertEquals("TD-1", l.issues[0].key)
        assertEquals("deadbeef", l.issues[0].agentTask)
        assertFalse(IssueRules.forPeople(l.issues[0]))
        assertEquals("TD", l.groups[0].key)
        assertEquals("me", l.me)
    }

    @Test fun demoAnswersIssues() {
        Demo.reset()
        val l = json.decodeFromString(IssueList.serializer(), Demo.handle("/api/issues", "GET", null))
        assertTrue(l.issues.size >= 8)
        assertTrue(IssueRules.Lane.entries.all { lane -> IssueRules.lane(l.issues, lane).isNotEmpty() })
        val backlog = IssueRules.lane(l.issues, IssueRules.Lane.BACKLOG).first()
        Demo.handle("/api/issues/${backlog.key}", "POST", """{"status":"done"}""")
        val after = json.decodeFromString(IssueList.serializer(), Demo.handle("/api/issues", "GET", null))
        assertEquals("done", after.issues.first { it.id == backlog.id }.status)
        // The demo has no to-dos of agents.
        assertTrue(l.issues.all(IssueRules::forPeople))
        val added = json.decodeFromString(Issue.serializer(), Demo.handle("/api/issues", "POST", """{"title":"New one","tidy":true}"""))
        assertEquals("I-1", added.key)
    }
}
