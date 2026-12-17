package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.ArgRow
import dev.taskdesk.mobile.api.ChatEvent
import dev.taskdesk.mobile.api.Link
import dev.taskdesk.mobile.api.Reaction
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MessageActionsTest {
    @Test
    fun reactionsToggleApplyingAndChips() {
        val added = Reactions.toggle(null, emoji = "👍", by = "person", who = "alice", on = true, at = 1.0)
        assertEquals(1, added.size)
        val again = Reactions.toggle(added, emoji = "👍", by = "person", who = "alice", on = true, at = 2.0)
        assertEquals(1, again.size)
        val withAgent = Reactions.toggle(again, emoji = "👍", by = "agent", who = null, on = true, at = 3.0)
        val withOther = Reactions.toggle(withAgent, emoji = "🎉", by = "person", who = "bob", on = true, at = 4.0)
        val chips = Reactions.chips(withOther, me = "alice")
        assertEquals(
            listOf(
                Reactions.Chip("👍", 2, mine = true, agent = true),
                Reactions.Chip("🎉", 1, mine = false, agent = false),
            ),
            chips,
        )
        val removed = Reactions.toggle(withOther, emoji = "👍", by = "person", who = "alice", on = false, at = 5.0)
        assertEquals(Reactions.Chip("👍", 1, mine = false, agent = true), Reactions.chips(removed, me = "alice").first())

        val pending = Reactions.applying(
            listOf(Reaction("👍", "agent", null, 1.0)),
            listOf(Reactions.Pending("👍", true), Reactions.Pending("❤️", true)),
            who = null,
        )
        assertEquals(
            listOf(
                Reactions.Chip("👍", 2, mine = true, agent = true),
                Reactions.Chip("❤️", 1, mine = true, agent = false),
            ),
            Reactions.chips(pending, me = null),
        )
    }

    @Test
    fun citesSplitCitedEventAndRepliesTo() {
        assertEquals(Cites.Split(null, null, "Plain text"), Cites.split("Plain text"))
        val both = Cites.split("[On: Fix the offline start]\n[Replying to Alice's message]\n> my local mac app should …\n\nDone, it works.")
        assertEquals("Fix the offline start", both.on)
        assertEquals(Quote("Alice's message", "my local mac app should …"), both.quote)
        assertEquals("Done, it works.", both.body)
        assertEquals(Cites.Split("Docs", null, "Wrote the guide."), Cites.split("[On: Docs]\n\nWrote the guide."))

        val evs = listOf(
            ChatEvent(id = "u1", at = 1.0, kind = "user", text = "Fix the login", by = "person"),
            ChatEvent(id = "u2", at = 2.0, kind = "user", text = "And then: my local **Mac app** should also work without the server, please", by = "person"),
            ChatEvent(id = "a1", at = 3.0, kind = "assistant", text = "[Replying to my message]\n> my local Mac app should also work without …\n\nOn it."),
            ChatEvent(id = "a2", at = 4.0, kind = "assistant", text = "[Replying to my message]\n> Fix the login\n\nFixed."),
            ChatEvent(id = "a3", at = 5.0, kind = "assistant", text = "[Replying to my message]\n> nothing like that\n\nHm."),
        )
        assertEquals("u2", Cites.citedEvent(evs, Quote("my message", "my local Mac app should also work without …"))?.id)
        assertEquals("u1", Cites.citedEvent(evs, Quote("x", "fix the LOGIN"))?.id)
        assertNull(Cites.citedEvent(evs, Quote("x", "nothing like that")))
        assertNull(Cites.citedEvent(evs, Quote("x", "Fix the login"), before = 0))
        assertEquals(mapOf("u2" to listOf("a1"), "u1" to listOf("a2")), Cites.repliesTo(evs))
    }

    @Test
    fun speakableStripsMarkdownAndCites() {
        val md = "[On: Build]\n[Replying to my message]\n> check it\n\n**Done** with [PR #1](https://example.com/pr/1).\n```kotlin\nval x = 1\n```\nCheck `foo`."
        assertEquals("Done with PR 1. Check foo.", MessageSpeech.speakable(md))
    }

    @Test
    fun chatLinksExtractsCardsThenMessagesDeduplicated() {
        val evs = listOf(
            ChatEvent(id = "a1", at = 1.0, kind = "assistant", text = "See [Docs](https://docs.example.com/guide) and https://example.com/a."),
            ChatEvent(id = "k1", at = 2.0, kind = "ask", question = "Pick one", links = listOf(Link("Preview", "https://preview.example.com/1"))),
            ChatEvent(id = "a2", at = 3.0, kind = "assistant", text = "Again https://preview.example.com/1 and https://example.com/b;"),
        )
        val links = ChatLinks.extract(evs)
        assertEquals(
            listOf(
                "https://preview.example.com/1",
                "https://example.com/b",
                "https://docs.example.com/guide",
                "https://example.com/a",
            ),
            links.map { it.url },
        )
        assertEquals("Preview", links[0].label)
        assertEquals("preview.example.com", links[0].host)
        assertEquals("Docs", links[2].label)
    }

    @Test
    fun queuedEditRestoreExtractsQuoteAndBody() {
        val evs = listOf(
            ChatEvent(id = "a1", at = 1.0, kind = "assistant", text = "Hello world"),
            ChatEvent(id = "q1", at = 2.0, kind = "user", text = "[Replying to the agent's message]\n> Hello world\n\nFollow up text\n\nAttached files (open them with the Read tool):\n- /tmp/a.png", by = "person", queued = true),
        )
        val r = QueuedEdit.restore(evs[1].text.orEmpty(), evs, "q1")
        assertEquals("Follow up text", r.text)
        assertEquals("a1", r.sourceId)
        assertEquals("the agent's message", r.quote?.who)
    }

    @Test
    fun toolInputJsonFallback() {
        val plan = ChatEvent(id = "t1", at = 1.0, kind = "tool", name = "TaskCreate", args = """{"subject":"A"}""")
        assertEquals("""{"subject":"A"}""", ToolInputJson.fallback(plan))
        val bash = ChatEvent(id = "t2", at = 2.0, kind = "tool", name = "Bash", kv = listOf(ArgRow("description", "List")), cmd = "ls -la")
        val fallback = ToolInputJson.fallback(bash)
        assertTrue(fallback.contains("\"command\""))
        assertTrue(fallback.contains("ls -la"))
        assertTrue(fallback.contains("\"description\""))
    }
}
