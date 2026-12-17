package dev.taskdesk.mobile

import dev.taskdesk.mobile.ui.AutomationSummary
import dev.taskdesk.mobile.ui.ErrorSummary
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The Automation row's one-line summary (AutomationSummary in ui/NoteRow.kt): every case of
 *  shared/items/originsummary.cases.json, the same cases as shared/items/originsummary.test.ts and the iPhone's
 *  AutomationSummaryTests. */
class AutomationSummaryTest {
    @Test
    fun everyCase() {
        val text = javaClass.classLoader!!.getResource("originsummary.cases.json")!!.readText()
        val cases = Json.parseToJsonElement(text).jsonObject["cases"]!!.jsonArray
        assertTrue(cases.size >= 7)
        for (c in cases) {
            val o = c.jsonObject
            val input = o["text"]!!.jsonPrimitive.content
            assertEquals(input, o["summary"]!!.jsonPrimitive.content, AutomationSummary.of(input))
        }
        val errorCases = Json.parseToJsonElement(text).jsonObject["errorCases"]!!.jsonArray
        assertTrue(errorCases.size >= 5)
        for (c in errorCases) {
            val o = c.jsonObject
            val input = o["text"]!!.jsonPrimitive.content
            assertEquals(input, o["summary"]!!.jsonPrimitive.content, ErrorSummary.of(input))
        }
    }
}
