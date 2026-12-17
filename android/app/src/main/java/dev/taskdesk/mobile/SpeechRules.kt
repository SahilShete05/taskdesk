package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.SpeechPrefs
import dev.taskdesk.mobile.api.SpeechStatus
import dev.taskdesk.mobile.api.SpeechTestResult
import java.util.Locale

/** Settings › Voice's rules, the web's (web/VoiceSettings.tsx, web/speech.ts): which local models show, the server's
 *  choice as one value, the line under the Speech service, the recommendation, the test's details. */
object SpeechRules {
    const val RECOMMENDED_CLOUD = "gemini"
    const val APPLE = "Apple Speech" // i18n-ignore: a product name
    private val ROLE_ORDER = listOf("recommended", "faster", "accurate")

    /** A local model's role in words. Where Apple Speech runs (`apple`) it is the recommended pick, so no local model is
     *  called Recommended there (web/speech.ts shownRole). */
    fun roleName(role: String?, apple: Boolean = false): String? = when (role) {
        "recommended" -> if (apple) null else tr("Recommended")
        "faster" -> tr("Faster")
        "accurate" -> tr("More accurate")
        else -> null
    }

    /** "731 MB", "2.4 GB". */
    fun size(bytes: Double): String = if (bytes >= 1e9) String.format(Locale.ROOT, "%.1f GB", bytes / 1e9) else "${maxOf(1, Math.round(bytes / 1e6))} MB"

    /** Download progress in whole percent; 100 only once checked. */
    fun percent(downloaded: Double, size: Double): Int = if (size > 0) minOf(99, (downloaded * 100 / size).toInt()) else 0

    fun cloudName(c: SpeechStatus.Cloud): String = if (c.id == "xai") "Grok Voice Transcribe" else c.label // i18n-ignore: a product name

    /** The local models worth offering: the catalog's picks for the person's languages, the downloaded ones, the one in use. */
    fun localModels(s: SpeechStatus): List<SpeechStatus.Model> =
        if (!s.supported) emptyList()
        else s.models.filter { it.role != null || it.state == "installed" || it.active }.sortedBy { m -> m.role?.let { ROLE_ORDER.indexOf(it) }?.takeIf { it >= 0 } ?: 9 }

    /** The server's choice as one value: auto, off, apple, local:<id>, cloud:<provider>. */
    fun value(p: SpeechPrefs): String {
        val e = p.engine ?: "auto"
        if (e == "cloud" && p.cloud != null) return "cloud:" + p.cloud.provider
        if (e == "local" && p.model != null) return "local:" + p.model
        return if (e in listOf("apple", "off", "auto")) e else ""
    }

    /** What Automatic uses now (a downloaded model, the server's whisper.cpp or a cloud key). */
    fun autoName(s: SpeechStatus): String = if (s.route.engine == "none" || s.route.engine == "off") "" else s.route.label

    fun cloudInUse(s: SpeechStatus, p: SpeechPrefs): SpeechStatus.Cloud? = if (p.engine == "cloud" && p.cloud != null) s.cloud.firstOrNull { it.id == p.cloud.provider } else null

    private fun loading(s: SpeechStatus) = s.models.firstOrNull { it.active && (it.state == "downloading" || it.state == "verifying") }
    private fun failed(s: SpeechStatus) = s.models.firstOrNull { it.active && it.error != null }
    private fun slow(s: SpeechStatus, p: SpeechPrefs) = s.route.slow == true && (p.engine ?: "auto") == "auto"

    /** The line under the Speech service: a download, a failure, too slow, or what it is. */
    fun sub(s: SpeechStatus, p: SpeechPrefs, server: Boolean): String {
        loading(s)?.let { m -> return if (m.state == "verifying") tr("Checking {name}…", "name" to m.name) else tr("Downloading {name}… {p}%", "name" to m.name, "p" to percent(m.downloaded ?: 0.0, m.size)) }
        failed(s)?.error?.let { return it }
        if (slow(s, p)) return if (server) tr("Local speech to text is too slow on this server. Add a cloud key, or pick a faster model.") else tr("Local speech to text is too slow on this computer. Add a cloud key, or pick a faster model.")
        return tr("Where your speech is turned into text.")
    }

    /** The line only when it says more than what it is. */
    fun alert(s: SpeechStatus, p: SpeechPrefs, server: Boolean): String? = if (loading(s) != null || failed(s)?.error != null || slow(s, p)) sub(s, p, server) else null

    /** No cloud service transcribes yet: the cloud is more accurate, and Gemini's free tier needs no card. Not while
     *  Apple Speech transcribes (the recommended default on a Mac, web/VoiceSettings.tsx). */
    fun recommend(s: SpeechStatus): Boolean = s.route.engine != "cloud" && s.route.engine != "apple" && s.cloud.any { it.id == RECOMMENDED_CLOUD }

    /** The Speech service row's value. */
    fun summary(s: SpeechStatus, p: SpeechPrefs): String {
        val v = value(p)
        return when {
            v == "auto" -> autoName(s).let { if (it.isEmpty()) tr("Automatic") else tr("Automatic") + " · " + it }
            v == "off" -> tr("Off")
            v == "apple" -> APPLE
            v.startsWith("local:") -> s.models.firstOrNull { it.id == v.removePrefix("local:") }?.name ?: v.removePrefix("local:")
            v.startsWith("cloud:") -> s.cloud.firstOrNull { it.id == v.removePrefix("cloud:") }?.let(::cloudName) ?: v.removePrefix("cloud:")
            else -> tr("Not set")
        }
    }

    /** A local model's second line: its role and size, or its download. */
    fun modelLine(m: SpeechStatus.Model, apple: Boolean = false): String = when (m.state) {
        "downloading" -> tr("Downloading {name}… {p}%", "name" to m.name, "p" to percent(m.downloaded ?: 0.0, m.size))
        "verifying" -> tr("Checking {name}…", "name" to m.name)
        else -> listOfNotNull(roleName(m.role, apple), size(m.size)).joinToString(" · ")
    }

    /** "Gemini · de · 1.2 s to text · 0.4 s clean-up", as the web's. */
    fun testMeta(r: SpeechTestResult, cleanup: Boolean): String {
        fun secs(ms: Double) = String.format(Locale.ROOT, "%.1f s", ms / 1000)
        return listOf(r.engine, r.language.orEmpty(), tr("{s} to text", "s" to secs(r.ms)), if (cleanup && r.raw.isNotBlank()) tr("{s} clean-up", "s" to secs(r.cleanupMs)) else "")
            .filter { it.isNotEmpty() }.joinToString(" · ")
    }

    /** "sonnet" → "Sonnet" (the Claude aliases); other model ids stay. */
    /** A clean-up model's name: the server's display name (`labels`), else (older servers) the id. */
    fun modelName(m: String, labels: Map<String, String> = emptyMap()): String = labels[m]?.takeIf { it.isNotBlank() } ?: if (m in listOf("sonnet", "haiku", "opus")) m.replaceFirstChar { it.uppercase() } else m

    /** Where each provider makes an API key (the key dialog links there). */
    val KEY_PAGES = mapOf(
        "openai" to "https://platform.openai.com/api-keys",
        "openrouter" to "https://openrouter.ai/settings/keys",
        "gemini" to "https://aistudio.google.com/app/apikey",
        "xai" to "https://console.x.ai/",
        "elevenlabs" to "https://elevenlabs.io/app/settings/api-keys",
    )

    /** The languages to offer for adding: the common ones and every local model's (web/speech.ts speechLanguageChoices). */
    fun offered(s: SpeechStatus?, mine: List<String>): List<String> {
        val all = LinkedHashSet(LanguageAdd.COMMON)
        s?.models?.forEach { m -> m.languages.filter { Regex("^[a-z]{2,3}$").matches(it) }.forEach(all::add) }
        return all.filter { it !in mine }
    }
}

/** The "Add a language" search (web/langsearch.ts, the web's LanguageAdd): empty, the suggested languages (this phone's,
 *  then the most spoken ones) and below them every language A–Z; a query finds a language by its name here, its own name
 *  ("Deutsch") or its code, without accents. */
object LanguageAdd {
    /** Languages most speech engines know (web/speech.ts COMMON_LANGUAGES). */
    val COMMON = listOf("en", "de", "fr", "es", "it", "pt", "nl", "pl", "tr", "sv", "da", "no", "fi", "cs", "ru", "uk", "ja", "zh", "ko", "ar", "hi")

    data class Row(val code: String, val name: String, val native: String)

    /** Exact matches for an alternate name or language code rank beside an exact display name. */
    fun score(row: Row, query: String): Int {
        val full = SearchMatch.terms(query).joinToString(" ")
        if (full.isEmpty() || SearchMatch.fold(row.code) == full || SearchMatch.fold(row.native) == full) return 0
        return SearchMatch.score(listOf(row.name, row.native, row.code), query) ?: -1
    }

    private val az = Comparator<Row> { a, b -> java.text.Collator.getInstance(Locale.ROOT).compare(a.name, b.name) }

    /** Empty query: the suggested ones first (in their order), then the others A–Z. A query: best matches first, then A–Z. */
    fun list(rows: List<Row>, query: String, suggested: List<String>): Pair<List<Row>, List<Row>> {
        if (SearchMatch.terms(query).isEmpty()) {
            val top = suggested.mapNotNull { c -> rows.firstOrNull { it.code == c } }
            return top to rows.filter { it.code !in suggested }.sortedWith(az)
        }
        val hits = rows.map { it to score(it, query) }.filter { it.second >= 0 }
        return emptyList<Row>() to hits.sortedWith(compareBy<Pair<Row, Int>> { it.second }.thenComparator { a, b -> az.compare(a.first, b.first) }).map { it.first }
    }

    /** The languages to suggest: the phone's own, then the most spoken ones; only offered ones, at most 6. */
    fun suggest(offered: List<String>, device: List<String>): List<String> {
        val out = mutableListOf<String>()
        for (c in device.map { it.split("-", "_").first().lowercase(Locale.ROOT) } + listOf("en", "de", "es", "fr", "it", "pt")) {
            if (c in offered && c !in out) out += c
            if (out.size == 6) break
        }
        return out
    }

    /** A language's name in the app's language ("de" → "German"). */
    fun nameOf(code: String): String {
        val locale = if (I18n.lang == Lang.DE) Locale.GERMAN else Locale.ENGLISH
        return Locale(code).getDisplayLanguage(locale).ifBlank { code }.replaceFirstChar { it.uppercase() }
    }

    /** Its name in the language itself ("Deutsch"); empty when it has none. */
    fun native(code: String): String {
        val n = Locale(code).getDisplayLanguage(Locale(code)).replaceFirstChar { it.uppercase() }
        return if (n.isBlank() || n == code) "" else n
    }
}
