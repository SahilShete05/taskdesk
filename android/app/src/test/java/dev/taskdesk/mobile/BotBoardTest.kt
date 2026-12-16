package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.BotStats
import dev.taskdesk.mobile.ui.ChatMenu
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The Bots board rules (BotBoard.kt, Bots.kt): filtering, empty folders, folder rename/delete, and Inbox manager. */
class BotBoardTest {
    private fun bot(
        id: String,
        company: String? = null,
        unit: String? = null,
        channel: String? = null,
        working: Boolean = false,
        needsYou: Boolean = false,
        ib: BotStats.InboxStats? = null,
    ) = BotStats(
        id = id,
        title = id,
        bot = BotStats.Info(name = id, company = company, unit = unit),
        working = working,
        needsYou = needsYou,
        channel = channel,
        ib = ib,
    )

    @Test fun `empty folders and rename or delete path transforms`() {
        val b = bot("a", "Acme", "Eng / QA")
        assertEquals("Acme / Eng / QA", BotBoard.path(b))
        assertEquals("Acme / Platform / QA", BotBoard.change("Acme / Eng / QA", "Acme / Eng", "Acme / Platform"))
        assertEquals("Acme", BotBoard.change("Acme / Eng / QA", "Acme / Eng", null))
        assertEquals("", BotBoard.change("Acme", "Acme", null))

        val tree = Bots.tree(listOf(bot("a", "Acme")), listOf("Acme / Platform", "Growth"))
        assertEquals(listOf("Acme", "Growth"), tree.map { it.name })
        assertEquals(listOf("Platform"), tree[0].kids.map { it.name })
    }

    @Test fun `filter matches text, state and company`() {
        val a = bot("alpha", "Acme", working = true)
        val b = bot("beta", "Acme", needsYou = true)
        val im = bot("im", channel = "inbox", working = true, ib = BotStats.InboxStats(on = true, waiting = 4, looked = 10, drafts = 2))
        assertTrue(BotBoard.matches(a, "alp", "working", "Acme"))
        assertFalse(BotBoard.matches(b, "", "working", "Acme"))
        assertTrue(BotBoard.matches(b, "", "needs", "Acme"))
        assertFalse(BotBoard.matches(im, "", "working", null))
        assertTrue(BotBoard.matches(im, "inbox", "", "Personal"))
    }

    @Test fun `inbox manager tiles and Personal grouping`() {
        val im = bot("im", channel = "inbox", ib = BotStats.InboxStats(on = true, waiting = 4, looked = 10, drafts = 2))
        assertEquals("Personal", BotBoard.path(im))
        val tiles = ChatMenu.tiles(im)
        assertEquals(listOf("Inbox manager", "Looked at", "Drafts ready", "AI use"), tiles.map { it.label })
        assertEquals("On", tiles[0].value)
        assertEquals("10", tiles[1].value)
        assertEquals("2", tiles[2].value)
    }
}
