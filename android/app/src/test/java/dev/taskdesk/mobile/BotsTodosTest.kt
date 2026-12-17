package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.BotStats
import dev.taskdesk.mobile.api.OwnTodo
import dev.taskdesk.mobile.api.TaskItem
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.ZoneOffset

/** The Bot sheet (BotRules), New task (NewTaskRules) and To-dos › Done (TodoRules.done). */
class BotsTodosTest {
    @Test fun money() {
        assertEquals("$12", BotRules.money(12.0))
        assertEquals("$12.50", BotRules.money(12.5))
        assertEquals("$150", BotRules.money(149.6))
        assertEquals("$12 / $150 a month", BotRules.spendText(12.0, 150.0))
        assertEquals("$3.20 this month", BotRules.spendText(3.2, 0.0))
        assertEquals("no budget", BotRules.spendText(0.0, 0.0))
    }

    @Test fun budgetField() {
        assertEquals(0.0, BotRules.budget(" ")!!, 0.0)
        assertEquals(12.5, BotRules.budget("12,5")!!, 0.0)
        assertNull(BotRules.budget("ten"))
        assertNull(BotRules.budget("-3"))
        assertEquals("", BotRules.budgetField(0.0))
        assertEquals("50", BotRules.budgetField(50.0))
    }

    @Test fun cronWords() {
        assertEquals("Every day 07:00", BotRules.cronWords("0 7 * * *"))
        assertEquals("Weekdays 09:00", BotRules.cronWords("0 9 * * 1-5"))
        assertEquals("Every 30 min", BotRules.cronWords("*/30 * * * *"))
        assertEquals("Every hour at :05", BotRules.cronWords("5 * * * *"))
        assertEquals("Every 2 h at :15", BotRules.cronWords("15 */2 * * *"))
        assertEquals("Fri 17:00", BotRules.cronWords("0 17 * * 5"))
        assertEquals("Mon, Wed 08:00, 18:00", BotRules.cronWords("0 8,18 * * 1,3"))
        assertEquals("0 0 1 * *", BotRules.cronWords("0 0 1 * *"))
        assertEquals("nonsense", BotRules.cronWords("nonsense"))
    }

    @Test fun whenText() {
        val now = 1_800_000_000_000L
        assertEquals("08:00", BotRules.whenText((now / 86_400_000 * 86_400_000 + 8 * 3_600_000L).toDouble(), now, ZoneOffset.UTC))
        assertTrue(BotRules.whenText((now + 2 * 86_400_000L).toDouble(), now, ZoneOffset.UTC).matches(Regex("[A-Z][a-z]{2} \\d\\d:\\d\\d")))
    }

    @Test fun botEdit() {
        val info = BotStats.Info(name = "Scout", face = "🔭", job = "Finds customers", budget = 50.0, level = 1)
        val same = BotRules.Edit("🔭", "Scout ", "Finds customers", "50", 1)
        assertTrue(same.valid)
        assertFalse(same.changed(info))
        val e = same.copy(name = "Finder", budget = "")
        assertTrue(e.changed(info))
        assertEquals(mapOf("face" to "🔭", "name" to "Finder", "job" to "Finds customers", "budget" to 0.0, "level" to 1, "company" to "", "unit" to ""), e.body())
        assertEquals("🔭 Finder", e.title("🔭 Scout", info))
        assertNull("a title the person changed stays", e.title("Lead finder", info))
        // A drawn glyph face has no text form: the title is just the name, and its color comes from the face.
        assertEquals("Finder", same.copy(face = "g:ghost:blue", name = "Finder").title("🔭 Scout", info))
        assertEquals("Scout", BotRules.botTitle("g:ghost:blue", "Scout"))
        assertEquals(0xFF5B8FD9, BotRules.glyphColor("g:ghost:blue"))
        assertNull(BotRules.glyphColor("🔭"))
        assertFalse(same.copy(budget = "x").valid)
        assertFalse(same.copy(job = " ").valid)
    }

    @Test fun newTask() {
        repeat(50) { assertTrue(NewTaskRules.newId().matches(Regex("^[0-9a-f]{8}$"))) }
        assertEquals("New chat", NewTaskRules.title("  \n"))
        assertEquals("Fix the login", NewTaskRules.title("Fix the login\nand the tests"))
        assertEquals("Fix the login", NewTaskRules.title("[image #1] [image #2] Fix the login"))
        assertEquals("Fix the login", NewTaskRules.title("[image #1]\n\nFix the login"))
        assertEquals("New chat", NewTaskRules.title("[image #1]"))
        assertEquals("x".repeat(77) + "…", NewTaskRules.title("x".repeat(100)))
    }

    /** New tasks that did not start wait in a list (web/newdraft.test.ts): each empty New task takes one, its project's first. */
    @Test fun failedStartsWait() {
        val waiting = listOf("Check the totals" to "reports", "Write the release notes" to null)
        assertNull(NewTaskRules.take(waiting, "docs") { it.second })
        val (first, rest) = NewTaskRules.take(waiting, null) { it.second }!!
        assertEquals("Check the totals", first.first)
        assertEquals(listOf("Write the release notes" to null), rest)
    }

    /** #1106: the chat of a new task reads before its create reached the server; that 404 is no error line. */
    @Test fun newTaskNotYetThere() {
        val started = mapOf("a1b2c3d4" to 1_000L)
        assertTrue(NewTaskRules.notYet(404, "a1b2c3d4", started, 1_500L))
        assertTrue(NewTaskRules.notYet(404, "a1b2c3d4", started, 1_000L + NewTaskRules.STARTING_GRACE_MS - 1))
        // Long after the start, another code, another task or no task: a real error.
        assertFalse(NewTaskRules.notYet(404, "a1b2c3d4", started, 1_000L + NewTaskRules.STARTING_GRACE_MS))
        assertFalse(NewTaskRules.notYet(500, "a1b2c3d4", started, 1_500L))
        assertFalse(NewTaskRules.notYet(404, "ffffffff", started, 1_500L))
        assertFalse(NewTaskRules.notYet(404, null, started, 1_500L))

        // While a new task's create call is still in flight, the open chat does not fire GET /events yet.
        assertFalse(NewTaskRules.canRead("a1b2c3d4", setOf("a1b2c3d4")))
        assertTrue(NewTaskRules.canRead("a1b2c3d4", emptySet()))
        assertFalse(NewTaskRules.canRead(null, emptySet()))
    }

    /** #1106: an error line a read left goes with the next read that works; an action's error stays. */
    @Test fun errorLineAfterGoodRead() {
        assertNull(NewTaskRules.afterGoodRead("No such chat", "No such chat"))
        assertEquals("Only the owner can do this.", NewTaskRules.afterGoodRead("Only the owner can do this.", null))
        assertEquals("Not sent", NewTaskRules.afterGoodRead("Not sent", "No such chat"))
        assertNull(NewTaskRules.afterGoodRead(null, null))
    }

    @Test fun doneTodos() {
        val own = listOf(
            OwnTodo(id = "a", text = "Open", at = 1.0),
            OwnTodo(id = "b", text = "Old tick", group = "g1", done = true, doneAt = 10.0),
            OwnTodo(id = "c", text = "New tick", done = true, doneAt = 20.0),
        )
        val tasks = listOf(
            TaskItem(id = "t1", owner = "me", doneTodos = listOf(TaskItem.DoneTodo(i = 2, text = "Card one", at = 15.0))),
            TaskItem(id = "t2", owner = "bob", doneTodos = listOf(TaskItem.DoneTodo(i = 0, text = "Not mine", at = 30.0))),
        )
        val all = TodoRules.done(own, tasks, "me", null)
        assertEquals(listOf("own:c", "own:b", "t1#2"), all.map { it.key })
        assertEquals("t1", all[2].taskId)
        assertEquals(2, all[2].index)
        assertNull(all[2].ownId)
        assertEquals("filtered: own ones of the group only", listOf("own:b"), TodoRules.done(own, tasks, "me", "g1").map { it.key })
        val many = (1..40).map { OwnTodo(id = "x$it", text = "$it", done = true, doneAt = it.toDouble()) }
        assertEquals(30, TodoRules.done(many, emptyList(), null, null).size)
    }
}
