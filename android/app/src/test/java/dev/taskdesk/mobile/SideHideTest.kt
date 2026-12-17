package dev.taskdesk.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SideHideTest {
    @Test
    fun readEmptyOrBrokenHidesNothing() {
        assertEquals(emptySet<SideRow>(), SideHide.read(null))
        assertEquals(emptySet<SideRow>(), SideHide.read(""))
        assertEquals(emptySet<SideRow>(), SideHide.read("not json"))
        assertEquals(emptySet<SideRow>(), SideHide.read("{}"))
        assertEquals(emptySet<SideRow>(), SideHide.read("""["unknown","inbox"]"""))
    }

    @Test
    fun readKnownRowsAndDeduplicates() {
        assertEquals(setOf(SideRow.LATER, SideRow.TODOS), SideHide.read("""["todos","later","todos","inbox"]"""))
        // A Bots hidden by an older version is ignored: Bots follow Show Bots.
        assertEquals(setOf(SideRow.LATER), SideHide.read("""["bots","later"]"""))
    }

    @Test
    fun setAndEncodeRoundTrip() {
        val a = SideHide.set(emptySet(), SideRow.SCHEDULED, hide = true)
        assertFalse(SideHide.isShown(a, SideRow.SCHEDULED))
        assertTrue(SideHide.isShown(a, SideRow.TODOS))

        val b = SideHide.set(a, SideRow.LATER, hide = true)
        assertEquals("""["later","scheduled"]""", SideHide.encode(b))
        assertEquals(setOf(SideRow.LATER, SideRow.SCHEDULED), SideHide.read(SideHide.encode(b)))

        val c = SideHide.set(b, SideRow.SCHEDULED, hide = false)
        assertEquals("""["later"]""", SideHide.encode(c))
        assertTrue(SideHide.isShown(c, SideRow.SCHEDULED))
    }
}
