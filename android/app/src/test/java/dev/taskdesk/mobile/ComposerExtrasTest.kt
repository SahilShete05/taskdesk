package dev.taskdesk.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ComposerExtrasTest {
    @Test
    fun repeatScheduleRoundTripsStandardCrons() {
        val day = RepeatSchedule(RepeatSchedule.Kind.DAY, hour = 8, minute = 30)
        assertEquals("30 8 * * *", day.toCron())
        assertEquals(RepeatSchedule.Kind.DAY, RepeatSchedule.fromCron("30 8 * * *").kind)

        val weekday = RepeatSchedule(RepeatSchedule.Kind.WEEKDAY, hour = 9, minute = 0)
        assertEquals("0 9 * * 1-5", weekday.toCron())
        assertEquals(RepeatSchedule.Kind.WEEKDAY, RepeatSchedule.fromCron("0 9 * * 1-5").kind)

        val week = RepeatSchedule(RepeatSchedule.Kind.WEEK, hour = 14, minute = 15, weekday = 3)
        assertEquals("15 14 * * 3", week.toCron())
        val parsedWeek = RepeatSchedule.fromCron("15 14 * * 3")
        assertEquals(RepeatSchedule.Kind.WEEK, parsedWeek.kind)
        assertEquals(3, parsedWeek.weekday)

        val month = RepeatSchedule(RepeatSchedule.Kind.MONTH, hour = 10, minute = 0, dayOfMonth = 15)
        assertEquals("0 10 15 * *", month.toCron())
        val parsedMonth = RepeatSchedule.fromCron("0 10 15 * *")
        assertEquals(RepeatSchedule.Kind.MONTH, parsedMonth.kind)
        assertEquals(15, parsedMonth.dayOfMonth)

        assertNull(RepeatSchedule.OFF.toCron())
    }

    @Test
    fun cronProblemValidatesFieldsAndFrequency() {
        assertNull(RepeatSchedule.cronProblem("0 9 * * 1-5"))
        assertTrue(RepeatSchedule.cronProblem("0 9 * *") != null)
        assertTrue(RepeatSchedule.cronProblem("*/5 * * * *") != null)
        assertTrue(RepeatSchedule.cronProblem("0 9 15 6 *") != null)
    }

    @Test
    fun folderRefsTriggerLabelAndMatch() {
        assertTrue(FolderRefs.atTrigger("@"))
        assertTrue(FolderRefs.atTrigger("check @"))
        assertFalse(FolderRefs.atTrigger("a@"))
        assertEquals("@src/ui/", FolderRefs.folderLabel("src/ui/"))
        assertEquals("~/project", FolderRefs.homePath("/home/alex/project"))
        assertEquals("~/project", FolderRefs.homePath("/Users/alex/project"))
        assertEquals("check @src/ui/ ", FolderRefs.insertFolder("check @", "@src/ui/", replaceTrailingAt = true))
        assertEquals("check @src/ui/ ", FolderRefs.insertFolder("check", "@src/ui/", replaceTrailingAt = false))
        assertEquals(listOf("src/ui", "docs/guide"), FolderRefs.matchFolders(listOf("docs/guide", "src/ui"), "ui"))
    }

    @Test
    fun imageRefsInsertDropAndCompose() {
        assertEquals("[image #1] ", Attachments.insertRef("", 1))
        assertEquals("Look [image #1] ", Attachments.insertRef("Look", 1))
        assertEquals("Compare [image #1] [image #2]", Attachments.dropRef("Compare [image #1] [image #2] [image #3]", 2))
        val composed = Attachments.compose("Check [image #1]", listOf("/tmp/a.png", "/tmp/b.pdf"))
        assertTrue(composed.contains("- /tmp/a.png (image #1)"))
        assertTrue(composed.contains("- /tmp/b.pdf"))
        assertFalse(composed.contains("/tmp/b.pdf (image"))
    }
}
