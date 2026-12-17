package dev.taskdesk.mobile

import dev.taskdesk.mobile.ui.ChipColors
import dev.taskdesk.mobile.ui.CountSize
import dev.taskdesk.mobile.ui.DotTone
import dev.taskdesk.mobile.ui.NoticeTone
import dev.taskdesk.mobile.ui.PROGRESS_TRACK
import dev.taskdesk.mobile.ui.PartSize
import dev.taskdesk.mobile.ui.ProgressSize
import dev.taskdesk.mobile.ui.ProgressTone
import dev.taskdesk.mobile.ui.progressValue
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.double
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The shared parts (Notice, Progress in ui/Theme.kt; Chip, Dot in ui/Parts.kt) against web/ui/parts.cases.json, the spec
 *  web/ui/parts.test.ts checks the web's CSS with and the iPhone's PartsTests its parts. */
class PartsTest {
    private val spec: JsonObject = Json.parseToJsonElement(
        javaClass.classLoader!!.getResource("ui/parts.cases.json")!!.readText(),
    ).jsonObject

    /** The tokens Palette.part knows (its `when`), so a spec colour the phones lack fails here. */
    private val known = setOf("ink", "action", "ink-muted", "ink-faint", "surface", "surface-strong", "line", "live", "danger", "danger-soft", "info", "warn", "prio")

    private fun JsonObject.obj(k: String) = this[k]!!.jsonObject
    private fun JsonObject.str(k: String) = this[k]?.jsonPrimitive?.contentOrNull

    @Test
    fun count() {
        val count = spec.obj("count")
        assertEquals(count["compactHeight"]!!.jsonPrimitive.int, CountSize.compact.diameter)
        assertEquals(count["height"]!!.jsonPrimitive.int, CountSize.regular.diameter)
        assertEquals(count["stepHeight"]!!.jsonPrimitive.int, CountSize.step.diameter)
    }

    @Test
    fun dot() {
        val dot = spec.obj("dot")
        assertEquals(dot.obj("sizes").keys, PartSize.entries.map { it.name }.toSet())
        for (s in PartSize.entries) assertEquals(s.name, dot.obj("sizes")[s.name]!!.jsonPrimitive.int, s.dot)
        assertEquals(dot.obj("tones").keys, DotTone.entries.map { it.name }.toSet())
        for (t in DotTone.entries) {
            val want = dot.obj("tones").obj(t.name)
            assertEquals(t.name, want.str("token"), t.token)
            assertEquals(t.name, want["ring"]?.jsonPrimitive?.boolean ?: false, t.ring)
            assertTrue(t.token.toString(), t.token in known)
        }
    }

    @Test
    fun progress() {
        val p = spec.obj("progress")
        assertEquals(p.str("track"), PROGRESS_TRACK)
        assertEquals(p.obj("sizes").keys, ProgressSize.entries.map { it.name }.toSet())
        for (s in ProgressSize.entries) assertEquals(s.name, p.obj("sizes")[s.name]!!.jsonPrimitive.int, s.height)
        assertEquals(p.obj("tones").keys, ProgressTone.entries.map { it.name }.toSet())
        for (t in ProgressTone.entries) {
            assertEquals(t.name, p.obj("tones").str(t.name), t.token)
            assertTrue(t.token.toString(), t.token in known)
        }
        for (c in p["clamp"]!!.jsonArray) {
            val o = c.jsonObject
            val input = if (o["in"] == JsonNull) null else o["in"]!!.jsonPrimitive.doubleOrNull
            assertEquals(o["out"]!!.jsonPrimitive.double, progressValue(input), 0.0)
        }
        assertEquals(0.0, progressValue(Double.NaN), 0.0)
    }

    @Test
    fun chip() {
        val c = spec.obj("chip")
        assertEquals(c.obj("sizes").keys, PartSize.entries.map { it.name }.toSet())
        for (s in PartSize.entries) assertEquals(s.name, c.obj("sizes")[s.name]!!.jsonPrimitive.int, s.chip)
        assertEquals(c.obj("on").mapValues { it.value.jsonPrimitive.content }, ChipColors.on)
        assertEquals(c.obj("off").mapValues { it.value.jsonPrimitive.content }, ChipColors.off)
        for (t in ChipColors.on.values + ChipColors.off.values) assertTrue(t.toString(), t in known)
    }

    @Test
    fun notice() {
        val n = spec.obj("notice")
        assertEquals(n.obj("tones").keys, NoticeTone.entries.map { it.name }.toSet())
        for (t in NoticeTone.entries) {
            val want = n.obj("tones").obj(t.name)
            assertEquals(t.name, want.str("text"), t.text)
            assertEquals(t.name, want.str("fill"), t.fill)
            assertEquals(t.name, want["fillPercent"]?.jsonPrimitive?.int, t.fillPercent)
            assertTrue(t.name.toString(), t.text in known && t.fill in known)
        }
        for (c in n["role"]!!.jsonArray) {
            val o = c.jsonObject
            assertEquals(o.str("tone"), o.str("role"), NoticeTone.valueOf(o.str("tone")!!).role)
        }
    }
}
