package dev.taskdesk.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Settings › Voice › Languages: the search of "Add a language", the web's rules (web/langsearch.test.ts). */
class LanguageAddTest {
    private val rows = listOf(
        LanguageAdd.Row("de", "German", "Deutsch"),
        LanguageAdd.Row("mi", "Māori", "Māori"),
        LanguageAdd.Row("fr", "French", "Français"),
        LanguageAdd.Row("ms", "Malay", "Melayu"),
        LanguageAdd.Row("ml", "Malayalam", "മലയാളം"),
        LanguageAdd.Row("en", "English", "English"),
    )

    @Test fun score() {
        assertEquals(4, LanguageAdd.score(rows[0], "deu"))
        assertEquals(0, LanguageAdd.score(rows[0], "de"))
        assertEquals(0, LanguageAdd.score(rows[1], "maori"))
        assertEquals(0, LanguageAdd.score(rows[2], "francais"))
        assertEquals(-1, LanguageAdd.score(rows[0], "xyz"))
    }

    @Test fun queryOrder() {
        assertEquals(listOf("ms", "ml"), LanguageAdd.list(rows, "mala", emptyList()).second.map { it.code })
        assertEquals(listOf("ms", "ml", "mi", "de"), LanguageAdd.list(rows, "ma", emptyList()).second.map { it.code })
    }

    @Test fun suggestedFirst() {
        val (top, rest) = LanguageAdd.list(rows, "", listOf("fr", "en"))
        assertEquals(listOf("fr", "en"), top.map { it.code })
        assertEquals(listOf("de", "ms", "ml", "mi"), rest.map { it.code })
    }

    @Test fun suggest() {
        assertEquals(listOf("fr", "de", "en", "es"), LanguageAdd.suggest(listOf("de", "fr", "en", "es"), listOf("fr-CH", "de")))
        assertEquals(listOf("it"), LanguageAdd.suggest(listOf("it"), listOf("xx")))
    }

    @Test fun downloadAndSize() {
        assertEquals(99, SpeechRules.percent(100.0, 100.0))
        assertEquals(42, SpeechRules.percent(42.0, 100.0))
        assertEquals("731 MB", SpeechRules.size(731e6))
        assertEquals("2.4 GB", SpeechRules.size(2.4e9))
    }

    /** Where Apple Speech runs it is the recommended pick: no local model is called Recommended (web/speech.ts shownRole). */
    @Test fun noLocalRecommendedWhereAppleRuns() {
        assertNull(SpeechRules.roleName("recommended", apple = true))
        assertNull(SpeechRules.roleName(null, apple = true))
    }
}
