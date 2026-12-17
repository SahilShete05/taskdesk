package dev.taskdesk.mobile

/**
 * Pure rules for Repeat schedules (web/repeat.ts) and `@` folder references (web/folderrefs.ts).
 * Tested in ComposerExtrasTest.
 */
data class RepeatSchedule(
    val kind: Kind = Kind.OFF,
    val hour: Int = 9,
    val minute: Int = 0,
    /** 0 = Sunday ... 6 = Saturday */
    val weekday: Int = 1,
    /** 1..28 */
    val dayOfMonth: Int = 1,
    val cron: String = "0 9 * * 1-5",
) {
    enum class Kind {
        OFF, DAY, WEEKDAY, WEEK, MONTH, CRON,
    }

    fun toCron(): String? = when (kind) {
        Kind.OFF -> null
        Kind.CRON -> cron.trim().replace(Regex("\\s+"), " ").ifEmpty { null }
        Kind.DAY -> "$minute $hour * * *"
        Kind.WEEKDAY -> "$minute $hour * * 1-5"
        Kind.WEEK -> "$minute $hour * * ${weekday.coerceIn(0, 6)}"
        Kind.MONTH -> "$minute $hour ${dayOfMonth.coerceIn(1, 28)} * *"
    }

    val problem: String? get() = if (kind == Kind.CRON) cronProblem(cron) else null

    val timeText: String get() = "$hour:${"%02d".format(minute)}"

    fun words(t: (String, Array<out Pair<String, Any>>) -> String = ::trPlain): String = when (kind) {
        Kind.OFF -> t("Off", emptyArray())
        Kind.CRON -> cronWords(cron, t)
        Kind.DAY -> t("Every day {time}", arrayOf("time" to timeText))
        Kind.WEEKDAY -> t("Every weekday {time}", arrayOf("time" to timeText))
        Kind.WEEK -> t("Every {day} {time}", arrayOf("day" to t(WEEKDAYS.getOrElse(weekday) { "week" }, emptyArray()), "time" to timeText))
        Kind.MONTH -> {
            val n = dayOfMonth
            val ord = if (n % 100 in 11..13) t("{n}th", arrayOf("n" to n)) else when (n % 10) {
                1 -> t("{n}st", arrayOf("n" to n))
                2 -> t("{n}nd", arrayOf("n" to n))
                3 -> t("{n}rd", arrayOf("n" to n))
                else -> t("{n}th", arrayOf("n" to n))
            }
            t("Every month on the {date} {time}", arrayOf("date" to ord, "time" to timeText))
        }
    }

    companion object {
        val OFF = RepeatSchedule(kind = Kind.OFF)
        val WEEKDAY_DEFAULT = RepeatSchedule(kind = Kind.WEEKDAY)
        val WEEKDAYS = listOf("Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday")
        val WEEKDAY_ORDER = listOf(1, 2, 3, 4, 5, 6, 0)

        fun fromCron(raw: String): RepeatSchedule {
            val c = raw.trim().replace(Regex("\\s+"), " ")
            val f = c.split(" ")
            val base = RepeatSchedule(kind = Kind.CRON, cron = c)
            if (f.size != 5 || !f[0].all(Char::isDigit) || !f[1].all(Char::isDigit) || f[3] != "*") return base
            val m = f[0].toIntOrNull() ?: return base
            val h = f[1].toIntOrNull() ?: return base
            if (m !in 0..59 || h !in 0..23) return base
            val dom = f[2]
            val dow = f[4]
            if (dom == "*" && dow == "*") return base.copy(kind = Kind.DAY, hour = h, minute = m)
            if (dom == "*" && dow == "1-5") return base.copy(kind = Kind.WEEKDAY, hour = h, minute = m)
            if (dom == "*" && dow.length == 1 && dow[0] in '0'..'7') {
                return base.copy(kind = Kind.WEEK, hour = h, minute = m, weekday = (dow[0] - '0') % 7)
            }
            if (dow == "*" && dom.all(Char::isDigit)) {
                val d = dom.toIntOrNull()
                if (d != null && d in 1..28) return base.copy(kind = Kind.MONTH, hour = h, minute = m, dayOfMonth = d)
            }
            return base
        }

        fun cronProblem(raw: String, t: (String, Array<out Pair<String, Any>>) -> String = ::trPlain): String? {
            val f = raw.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
            if (f.size != 5) return t("Use 5 fields: minute hour day-of-month month day-of-week.", emptyArray())
            val min = f[0].toIntOrNull()
            if (!f[0].all(Char::isDigit) || min == null || min !in 0..59) {
                return t("A schedule runs at most once an hour (use one minute, e.g. 0).", emptyArray())
            }
            if (f[2].all(Char::isDigit) && f[3].all(Char::isDigit) && f[4] == "*") {
                return t("This cron fires on one date only. Set a reminder instead.", emptyArray())
            }
            return null
        }

        fun cronWords(raw: String, t: (String, Array<out Pair<String, Any>>) -> String = ::trPlain): String {
            val c = raw.trim().replace(Regex("\\s+"), " ")
            val parsed = fromCron(c)
            if (parsed.kind != Kind.CRON) return parsed.words(t)
            val f = c.split(" ")
            val m = f.firstOrNull()?.takeIf { it.all(Char::isDigit) }?.toIntOrNull()
            if (f.size == 5 && m != null && f.drop(1).all { it == "*" }) {
                return t("Every hour at :{min}", arrayOf("min" to "%02d".format(m)))
            }
            return t("Custom: {cron}", arrayOf("cron" to c))
        }

        private fun trPlain(key: String, vars: Array<out Pair<String, Any>>): String =
            vars.fold(key) { s, (k, v) -> s.replace("{$k}", v.toString()) }
    }
}

object FolderRefs {
    fun atTrigger(text: String): Boolean {
        if (!text.endsWith("@")) return false
        return text.length == 1 || text[text.length - 2].isWhitespace()
    }

    fun folderLabel(path: String): String = "@${path.trimEnd('/')}/"

    fun homePath(path: String): String =
        path.replace(Regex("^/(Users|home)/[^/]+(?=/|$)"), "~")

    fun insertFolder(text: String, label: String, replaceTrailingAt: Boolean): String {
        val base = if (replaceTrailingAt && text.endsWith("@")) text.dropLast(1) else text
        val lead = if (base.isNotEmpty() && !base.last().isWhitespace()) " " else ""
        return "$base$lead$label "
    }

    fun matchFolders(paths: List<String>, query: String, max: Int = 60): List<String> {
        val words = query.lowercase().split(Regex("[\\s/]+")).filter { it.isNotEmpty() }
        if (words.isEmpty()) return paths.take(max)
        val last = words.last()
        val hits = paths.filter { p ->
            val l = p.lowercase()
            words.all { l.contains(it) }
        }
        return hits.mapIndexed { i, p ->
            val name = p.lowercase().substringAfterLast('/')
            val bucket = when {
                name.startsWith(last) -> 0
                name.contains(last) -> 1
                else -> 2
            }
            Triple(p, bucket * 100 + p.count { it == '/' } + 1, i)
        }.sortedWith(compareBy<Triple<String, Int, Int>> { it.second }.thenBy { it.third })
            .take(max)
            .map { it.first }
    }
}
