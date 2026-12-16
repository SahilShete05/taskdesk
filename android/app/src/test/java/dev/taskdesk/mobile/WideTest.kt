package dev.taskdesk.mobile

import android.view.KeyEvent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WideTest {
    @Test fun widthClass() {
        assertFalse(Wide.isWide(411))
        assertTrue(Wide.isWide(600))
        assertTrue(Wide.isWide(1280))
    }

    @Test fun listColumnStaysBetween320And400() {
        assertEquals(320, Wide.listWidth(600))
        assertEquals(400, Wide.listWidth(1280))
        assertEquals(331, Wide.listWidth(920))
    }

    @Test fun listHiddenFollowsTheIPhone() {
        // No open task: the list shows again.
        assertFalse(Wide.listHidden(true, "a", null, true))
        // A task opened while none was: the default decides.
        assertTrue(Wide.listHidden(false, null, "a", true))
        assertFalse(Wide.listHidden(true, null, "a", false))
        // From one task to another (or the same after a fold): the choice stays.
        assertTrue(Wide.listHidden(true, "a", "b", false))
        assertFalse(Wide.listHidden(false, "a", "a", true))
    }

    @Test fun shortcuts() {
        assertEquals(Shortcuts.Key.NewTask, Shortcuts.of(KeyEvent.KEYCODE_N, ctrl = true, shift = false))
        assertEquals(Shortcuts.Key.Refresh, Shortcuts.of(KeyEvent.KEYCODE_R, ctrl = true, shift = false))
        assertEquals(Shortcuts.Key.Back, Shortcuts.of(KeyEvent.KEYCODE_LEFT_BRACKET, ctrl = true, shift = false))
        assertEquals(Shortcuts.Key.ToggleList, Shortcuts.of(KeyEvent.KEYCODE_S, ctrl = true, shift = true))
        assertEquals(Shortcuts.Key.Archive, Shortcuts.of(KeyEvent.KEYCODE_A, ctrl = true, shift = true))
        assertEquals(Shortcuts.Key.Tab(0), Shortcuts.of(KeyEvent.KEYCODE_1, ctrl = true, shift = false))
        assertEquals(Shortcuts.Key.Tab(3), Shortcuts.of(KeyEvent.KEYCODE_4, ctrl = true, shift = false))
        assertEquals(Shortcuts.Key.Tab(4), Shortcuts.of(KeyEvent.KEYCODE_5, ctrl = true, shift = false))
        assertNull(Shortcuts.of(KeyEvent.KEYCODE_N, ctrl = false, shift = false))
        assertNull(Shortcuts.of(KeyEvent.KEYCODE_N, ctrl = true, shift = false, alt = true))
        assertNull(Shortcuts.of(KeyEvent.KEYCODE_S, ctrl = true, shift = false))
        assertTrue(Shortcuts.sends(KeyEvent.KEYCODE_ENTER, ctrl = true))
        assertFalse(Shortcuts.sends(KeyEvent.KEYCODE_ENTER, ctrl = false))
    }
}
