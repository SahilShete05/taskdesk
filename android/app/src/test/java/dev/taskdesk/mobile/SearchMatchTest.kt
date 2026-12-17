package dev.taskdesk.mobile

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/** The search rule (SearchMatch.kt): every case of web/search.cases.json, the same cases web/search.test.ts and the
 *  iPhone's SearchMatchTests run. */
class SearchMatchTest {
    @Test
    fun everyCase() {
        val text = javaClass.classLoader!!.getResource("search.cases.json")!!.readText()
        val cases = Json.parseToJsonElement(text).jsonObject["cases"]!!.jsonArray
        assertTrue(cases.size >= 40)
        for (c in cases) {
            val o = c.jsonObject
            val name = o["name"]!!.jsonPrimitive.content
            fun s(k: String) = o[k]!!.jsonPrimitive.content
            when {
                "fold" in o -> assertEquals(name, s("folded"), SearchMatch.fold(s("fold")))
                "terms" in o -> assertEquals(name, o["list"]!!.jsonArray.map { it.jsonPrimitive.content }, SearchMatch.terms(s("terms")))
                "fields" in o -> {
                    val fields = o["fields"]!!.jsonArray.map { if (it is JsonNull) null else it.jsonPrimitive.contentOrNull }
                    val want = o["score"]?.jsonPrimitive?.intOrNull
                    assertEquals(name, want, SearchMatch.score(fields, s("q")))
                    assertEquals(name, want != null, SearchMatch.matches(fields, s("q")))
                }
                "text" in o -> {
                    val want = o["ranges"]!!.jsonArray.map { r -> r.jsonArray.map { it.jsonPrimitive.int } }
                    assertEquals(name, want, SearchMatch.highlight(s("text"), s("q")).map { listOf(it.start, it.end) })
                }
                else -> fail("unknown case $name")
            }
        }
    }

    @Test
    fun filterKeepsOrderRankPutsBestFirst() {
        val rows = listOf("Redeploy", "Notes", "Deploy", "Deploy flow")
        assertEquals(listOf("Redeploy", "Deploy", "Deploy flow"), SearchMatch.filter(rows, "deploy") { listOf(it) })
        assertEquals(listOf("Deploy", "Deploy flow", "Redeploy"), SearchMatch.rank(rows, "deploy") { listOf(it) })
        assertEquals(rows, SearchMatch.rank(rows, "  ") { listOf(it) })
    }
}
