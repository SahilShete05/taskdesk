package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.BotStats
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The Bot sheet's fields from the web's Bot settings (BotRules: company, team, people, owner; web Bots.tsx). */
class BotSettingsTest {
    private fun bot(company: String? = null, unit: String? = null) = BotStats(id = "b", bot = BotStats.Info(name = "B", company = company, unit = unit))

    @Test fun companiesAndUnits() {
        val bots = listOf(bot("Acme ", "Engineering / Platform"), bot("personal"), bot("Beta", "engineering / Web"), bot(null, "Sales"), bot("Acme"))
        assertEquals(listOf("Acme", "Beta"), BotRules.companiesOf(bots))
        assertEquals(listOf("Acme", "Beta", "Personal"), BotRules.companySuggestions(bots))
        assertEquals(listOf("Engineering", "Engineering / Platform", "engineering / Web", "Sales"), BotRules.unitsOf(bots))
        assertEquals(listOf("Engineering", "Engineering / Platform"), BotRules.suggest(listOf("Engineering", "Engineering / Platform", "Sales"), "eng"))
        assertEquals(emptyList<String>(), BotRules.suggest(listOf("Sales"), "Sales"))
        assertEquals(3, BotRules.suggest(listOf("a", "b", "c"), "").size)
    }

    private val info = BotStats.Info(name = "Scout", face = "🔭", job = "Finds customers", budget = 50.0, level = 1, company = "Acme", unit = "Growth",
        team = listOf("td-bob"), manager = "td-bob", notify = "manager")

    @Test fun singleUserSendsCompanyAndUnitOnly() {
        val e = BotRules.Edit.of(info, shared = false, taskOwner = null, offerTo = null)
        assertFalse(e.changed(info))
        val c = e.copy(company = " Beta ", unit = "")
        assertTrue(c.changed(info))
        assertEquals(mapOf("face" to "🔭", "name" to "Scout", "job" to "Finds customers", "budget" to 50.0, "level" to 1, "company" to "Beta", "unit" to ""), c.body())
    }

    @Test fun sharedTeamManagerAndNotify() {
        val e = BotRules.Edit.of(info, shared = true, taskOwner = "td-alice", offerTo = null)
        assertFalse(e.changed(info))
        assertEquals("td-alice", e.owner)
        assertEquals(listOf("td-bob"), e.body()["team"])
        assertEquals("td-bob", e.body()["manager"])
        assertEquals("manager", e.body()["notify"])
        assertFalse("no offer without a new owner", "owner" in e.body())
        // Bob leaves the team: the manager goes back to the owner, which is sent as null.
        val off = e.flip("td-bob")
        assertEquals(emptyList<String>(), off.team)
        assertEquals("td-alice", off.manager)
        assertNull(off.body()["manager"])
        assertTrue(off.changed(info))
        // Carol joins; asking everyone.
        val all = e.flip("td-carol").copy(notify = "team")
        assertEquals(listOf("td-bob", "td-carol"), all.team)
        assertEquals("td-bob", all.manager)
        assertEquals("team", all.body()["notify"])
        assertEquals(listOf("td-alice", "td-bob", "td-carol"), all.ownerChoices())
        // A manager not on the team is never sent.
        assertNull(e.copy(manager = "td-dave").managerSent)
    }

    @Test fun ownerOfferAndTakeBack() {
        val e = BotRules.Edit.of(info, shared = true, taskOwner = "td-alice", offerTo = null)
        val offer = e.copy(owner = "td-bob")
        assertTrue(offer.offers)
        assertTrue(offer.changed(info))
        assertEquals("td-bob", offer.body()["owner"])
        assertEquals("owner", offer.body()["routeQuestions"])
        assertEquals("keep", offer.copy(routeQuestions = "keep").body()["routeQuestions"])
        assertEquals("Save offers it to Bob. Once Bob takes it over, it runs as Bob with their accounts and logins, its cards, approvals and to-dos go to them, and you leave it. Files in your home stay there.", BotRules.ownerHint(offer, "Bob"))
        assertEquals("🔭 Scout is offered to Bob: theirs once they take it over.", BotRules.savedText(offer, "Bob"))
        assertEquals("To hand it over, pick someone on its team.", BotRules.ownerHint(e, "Alice"))
        assertEquals("To hand it over, put the person on its team first.", BotRules.ownerHint(e.flip("td-bob"), "Alice"))
        // An open offer: the sheet starts on that person; the owner again takes it back.
        val open = BotRules.Edit.of(info, shared = true, taskOwner = "td-alice", offerTo = "td-bob")
        assertEquals("td-bob", open.owner)
        assertFalse(open.offers)
        assertFalse(open.changed(info))
        val back = open.copy(owner = "td-alice")
        assertTrue(back.offers)
        assertEquals("td-alice", back.body()["owner"])
        assertEquals("🔭 Scout saved.", BotRules.savedText(back, "Alice"))
        // Single user: never an owner.
        assertFalse(BotRules.Edit.of(info, shared = false, taskOwner = null, offerTo = null).copy(owner = "x").offers)
    }

    @Test fun budgetAsked() {
        assertEquals("Asked Alice for $80 a month.", BotRules.budgetAsked("""{"ok":true,"bot":{},"budgetAsked":true,"text":"Asked Alice for $80 a month."}"""))
        assertNull(BotRules.budgetAsked("""{"ok":true,"bot":{}}"""))
        assertNull(BotRules.budgetAsked(null))
        assertNull(BotRules.budgetAsked("not json"))
    }
}
