package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.BotStats

/** A folder is the company and up to three teams. Keep a blank company when
 * a Bot has teams but no project. Never change a fixed Bot's settings. */
object BotBoard {
    const val sep = " / "
    fun path(b: BotStats) = (listOf(if (b.channel != null) "Personal" else b.bot.company.orEmpty().trim()) +
        BotRules.unitParts(b.bot.unit).take(3)).joinToString(sep)
    fun fields(path: String) = mapOf("company" to path.substringBefore(sep), "unit" to path.substringAfter(sep, ""))
    fun contains(parent: String, path: String) = path.equals(parent, true) || path.startsWith(parent + sep, true)
    fun change(path: String, from: String, to: String?): String =
        if (!contains(from, path)) path else if (to == null) from.substringBeforeLast(sep, "") else to + path.drop(from.length)
    fun matches(b: BotStats, text: String, state: String, company: String?): Boolean {
        if (company != null && !path(b).substringBefore(sep).equals(company, ignoreCase = true)) return false
        if (state == "working" && !b.working || state == "needs" && !b.needsYou && b.stuck == null) return false
        if (b.channel != null && state.isNotEmpty()) return false
        return listOfNotNull(b.bot.name, b.bot.job, path(b), b.bot.metric?.text, b.channel).joinToString(" ").contains(text.trim(), true)
    }
    fun paths(bots: List<BotStats>, empty: List<String>): List<String> = (empty + bots.map(::path)).flatMap {
        val parts = it.split(sep)
        parts.indices.map { i -> parts.take(i + 1).joinToString(sep) }
    }.filter { it.isNotBlank() }.distinctBy { it.lowercase() }.sortedBy { it.lowercase() }
}
