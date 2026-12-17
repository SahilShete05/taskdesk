package dev.taskdesk.mobile

import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/** The Bot sheet's words and checks (ios/Taskdesk/BotSheet.swift, API.swift `BotStats`). Pure, tested. */
object BotRules {
    const val DEFAULT_FACE = "g:smile"

    /** Pastel color ids selectable in Bot settings ("" = onboarding mint default). */
    val PASTEL_COLOR_IDS = listOf("", "teal", "blue", "purple", "pink", "red", "orange", "yellow")

    /** Normalized settings pastel color id from a Bot face string ("" = onboarding mint). */
    fun pastelColorId(face: String): String {
        val raw = face.trim().split(':').getOrNull(2).orEmpty()
        if (raw == "green") return ""
        return if (raw in PASTEL_COLOR_IDS) raw else ""
    }

    /** Canonical circle Bot face for a chosen pastel color id. */
    fun makeFace(color: String): String = if (color.isEmpty()) DEFAULT_FACE else "g:smile:$color"

    /** A face as text: a drawn glyph ("g:<glyph>:<color>", web/BotFace.tsx) has none. */
    fun faceText(face: String): String = if (face.trim().startsWith("g:")) "" else face.trim()

    /** "<face> <name>", or just the name for a glyph face: a Bot's own title. */
    fun botTitle(face: String, name: String): String = listOf(faceText(face), name.trim()).filter { it.isNotEmpty() }.joinToString(" ")

    /** The color of a glyph face as ARGB (the web's FACE_COLORS); null: no color or not a glyph. */
    fun glyphColor(face: String): Long? = when (face.trim().split(':').getOrNull(2)) {
        "red" -> 0xFFD65A55; "orange" -> 0xFFD9784A; "yellow" -> 0xFFE5A840; "green" -> 0xFF669F4F
        "teal" -> 0xFF54998A; "blue" -> 0xFF5B8FD9; "purple" -> 0xFF7A67CC; "pink" -> 0xFFC25A85
        else -> null
    }

    /** The levels (web Bots.tsx, docs/bots.md): what a Bot may do without asking; in the app's language (a getter). */
    val LEVELS get() = listOf(tr("Watch and tell"), tr("Propose"), tr("Merge on green"), tr("Deploy"))

    /** "$12", "$12.50"; whole amounts and $100+ without cents. */
    fun money(d: Double): String = if (d >= 100 || d == Math.rint(d)) "$" + Math.round(d) else "$" + String.format(Locale.ROOT, "%.2f", d)

    /** "$12 / $150 a month", "$12 this month", "no budget". */
    fun spendText(spent: Double, budget: Double): String = when {
        budget > 0 -> tr("{spent} / {budget} a month", "spent" to money(spent), "budget" to money(budget))
        spent > 0 -> tr("{spent} this month", "spent" to money(spent))
        else -> tr("no budget")
    }

    /** The budget field: empty = 0, a comma counts as a point; null = not a number. */
    fun budget(text: String): Double? {
        val t = text.trim()
        if (t.isEmpty()) return 0.0
        return t.replace(',', '.').toDoubleOrNull()?.takeIf { it >= 0 && !it.isNaN() && !it.isInfinite() }
    }

    /** The budget as the field shows it first: empty for none, else the amount without the "$". */
    fun budgetField(budget: Double): String = if (budget == 0.0) "" else money(budget).removePrefix("$")

    /** "09:30" today, else "Tue 09:30" (BotStats.when). */
    fun whenText(ms: Double, now: Long = System.currentTimeMillis(), zone: ZoneId = ZoneId.systemDefault()): String {
        val t = Instant.ofEpochMilli(ms.toLong()).atZone(zone)
        val today = Instant.ofEpochMilli(now).atZone(zone).toLocalDate() == t.toLocalDate()
        return t.format(DateTimeFormatter.ofPattern(if (today) "HH:mm" else "EEE HH:mm", if (I18n.lang == Lang.DE) Locale.GERMAN else Locale.ENGLISH))
    }

    /** A cron line in a few words ("Every day 07:00", "Every 30 min"); anything unusual shows as it is (CronText). */
    fun cronWords(cron: String): String {
        val p = cron.trim().split(Regex("\\s+"))
        if (p.size != 5) return cron
        val (m, h, dom, mon) = p
        val dow = p[4]
        if (dom != "*" || mon != "*") return cron
        if (h == "*" && m.startsWith("*/")) m.removePrefix("*/").toIntOrNull()?.let { return tr("Every {n} min", "n" to it) }
        if (h == "*") m.toIntOrNull()?.let { return tr("Every hour at :{mm}", "mm" to "%02d".format(Locale.ROOT, it)) }
        val mm = m.takeIf { s -> s.isNotEmpty() && s.all { it.isDigit() } }?.toIntOrNull() ?: return cron
        if (h.startsWith("*/")) h.removePrefix("*/").toIntOrNull()?.let { return tr("Every {n} h at :{mm}", "n" to it, "mm" to "%02d".format(Locale.ROOT, mm)) }
        val parts = h.split(',')
        val hours = parts.mapNotNull { it.toIntOrNull() }
        if (hours.isEmpty() || hours.size != parts.size) return cron
        val times = hours.joinToString(", ") { "%02d:%02d".format(Locale.ROOT, it, mm) }
        return when (dow) {
            "*" -> tr("Every day {times}", "times" to times)
            "1-5" -> tr("Weekdays {times}", "times" to times)
            else -> {
                val names = listOf(tr("Sun"), tr("Mon"), tr("Tue"), tr("Wed"), tr("Thu"), tr("Fri"), tr("Sat"), tr("Sun"))
                val d = dow.split(',')
                val days = d.mapNotNull { it.toIntOrNull() }
                if (days.isEmpty() || days.size != d.size || days.any { it !in 0..7 }) cron else days.joinToString(", ") { names[it] } + " $times"
            }
        }
    }

    /** "Personal": the person's own matters; these Bots group with the assistant (web Bots.tsx `isPersonal`). */
    fun isPersonal(c: String?): Boolean = c?.trim()?.lowercase() == "personal"

    /** The companies in use, A-Z, without "Personal" (web Bots.tsx `companiesOf`). */
    fun companiesOf(bots: List<dev.taskdesk.mobile.api.BotStats>): List<String> =
        bots.mapNotNull { it.bot.company?.trim()?.takeIf { c -> c.isNotEmpty() && !isPersonal(c) } }.distinct().sortedWith(String.CASE_INSENSITIVE_ORDER)

    /** The Company field's suggestions: the companies in use, then "Personal" (the web's datalist). */
    fun companySuggestions(bots: List<dev.taskdesk.mobile.api.BotStats>): List<String> = companiesOf(bots) + "Personal"

    /** A suggestion as the chip shows it: "Personal" in the app's language (the value sent stays "Personal"). */
    fun suggestionLabel(s: String): String = if (isPersonal(s)) tr("Personal") else s

    /** "Engineering / Platform" → ["Engineering", "Platform"]. */
    fun unitParts(u: String?): List<String> = u.orEmpty().split('/').map { it.trim() }.filter { it.isNotEmpty() }

    /** The teams in use with every level above them ("Engineering" and "Engineering / Platform"), A-Z (web `unitsOf`). */
    fun unitsOf(bots: List<dev.taskdesk.mobile.api.BotStats>): List<String> {
        val out = mutableListOf<String>()
        for (b in bots) {
            val parts = unitParts(b.bot.unit)
            for (i in parts.indices) {
                val u = parts.subList(0, i + 1).joinToString(" / ")
                if (out.none { it.equals(u, ignoreCase = true) }) out += u
            }
        }
        return out.sortedWith(String.CASE_INSENSITIVE_ORDER)
    }

    /** The suggestions a free-text field shows under it: those that start with (or contain) what is typed, not the
     *  value itself, at most `max`. */
    fun suggest(all: List<String>, typed: String, max: Int = 6): List<String> {
        val t = typed.trim()
        if (all.any { it == t }) return emptyList()
        return all.filter { t.isEmpty() || it.contains(t, ignoreCase = true) }.take(max)
    }

    /** The budget answer of Save (server routes/tasks.ts): when an agent asked for more, the card's text; else null. */
    fun budgetAsked(answer: String?): String? = runCatching {
        val o = dev.taskdesk.mobile.api.json.parseToJsonElement(answer.orEmpty()) as kotlinx.serialization.json.JsonObject
        val asked = (o["budgetAsked"] as? kotlinx.serialization.json.JsonPrimitive)?.content == "true"
        if (asked) (o["text"] as? kotlinx.serialization.json.JsonPrimitive)?.content?.takeIf { it.isNotBlank() } else null
    }.getOrNull()

    /**
     * What Save sends (task action `bot`), and the rename that keeps the title on the Bot's own "🤖 Name" (web Bots.tsx
     * `BotSettings.save`). `shared`: a Taskdesk of several people (team, manager, notify and the owner go along);
     * `taskOwner`: the task's owner; `offerTo`: the person an open offer goes to (task.ownerOffer).
     */
    data class Edit(
        val face: String, val name: String, val job: String, val budget: String, val level: Int,
        val company: String = "", val unit: String = "",
        val team: List<String> = emptyList(), val manager: String = "", val notify: String = "manager", val owner: String = "",
        val shared: Boolean = false, val taskOwner: String? = null, val offerTo: String? = null,
        val routeQuestions: String = "owner",
    ) {
        val budgetValue: Double? get() = budget(budget)
        val valid: Boolean get() = name.isNotBlank() && job.isNotBlank() && budgetValue != null
        /** The owner the sheet shows first: the person an open offer goes to, else the owner. */
        val ownerWas: String get() = offerTo ?: taskOwner.orEmpty()
        /** The manager Save sends: null for the owner or someone not on the team. */
        val managerSent: String? get() = manager.takeIf { it.isNotEmpty() && it != taskOwner && it in team }
        /** Save offers the Bot (or takes an open offer back when it is the owner again). */
        val offers: Boolean get() = shared && owner.isNotEmpty() && owner != ownerWas
        fun changed(b: dev.taskdesk.mobile.api.BotStats.Info): Boolean =
            face != b.face || name.trim() != b.name || job.trim() != b.job || budgetValue != b.budget || level != b.level ||
                company.trim() != b.company.orEmpty() || unit.trim() != b.unit.orEmpty() ||
                (shared && (team.toSet() != b.team.orEmpty().toSet() || managerSent != b.manager?.takeIf { it != taskOwner } || notify != (b.notify ?: "manager"))) ||
                offers
        fun body(): Map<String, Any?> = buildMap {
            put("face", face.trim()); put("name", name.trim()); put("job", job.trim()); put("budget", budgetValue ?: 0.0); put("level", level)
            put("company", company.trim()); put("unit", unit.trim())
            if (shared) { put("team", team); put("manager", managerSent); put("notify", notify) }
            if (offers) {
                put("owner", owner)
                if (owner != taskOwner) put("routeQuestions", routeQuestions)
            }
        }
        /** The new title when the old one was still "<face> <name>"; null: keep it. */
        fun title(old: String, b: dev.taskdesk.mobile.api.BotStats.Info): String? {
            val now = botTitle(face, name)
            return now.takeIf { old == botTitle(b.face, b.name) && it != old }
        }
        /** A person on or off the team; a manager who leaves it gives the role back to the owner (web `Team.flip`). */
        fun flip(person: String): Edit {
            val next = if (person in team) team - person else team + person
            return copy(team = next, manager = if (manager !in next && manager != taskOwner) taskOwner.orEmpty() else manager)
        }
        /** The people the Owner row offers: the owner (or the person an offer goes to) and the team. */
        fun ownerChoices(): List<String> = (listOfNotNull(taskOwner) + team).distinct()

        companion object {
            /** The sheet's first values from the Bot (GET /api/bots) and its task. */
            fun of(b: dev.taskdesk.mobile.api.BotStats.Info, shared: Boolean, taskOwner: String?, offerTo: String?) = Edit(
                b.face, b.name, b.job, budgetField(b.budget), b.level, b.company.orEmpty(), b.unit.orEmpty(),
                b.team.orEmpty(), b.manager ?: taskOwner.orEmpty(), b.notify ?: "manager", offerTo ?: taskOwner.orEmpty(),
                shared, taskOwner, offerTo,
            )
        }
    }

    /** The hint under the Owner row (web Bots.tsx `Owner`). `name`: the picked person's name. */
    fun ownerHint(e: Edit, name: String): String = when {
        e.owner != e.taskOwner -> tr("Save offers it to {name}. Once {name} takes it over, it runs as {name} with their accounts and logins, its cards, approvals and to-dos go to them, and you leave it. Files in your home stay there.", "name" to name)
        e.ownerChoices().size > 1 -> tr("To hand it over, pick someone on its team.")
        else -> tr("To hand it over, put the person on its team first.")
    }

    /** The toast after Save (web `BotSettings.save`). `person`: the name of the one it is offered to. */
    fun savedText(e: Edit, person: String): String = (faceText(e.face) + " " + (
        if (e.offers && e.owner != e.taskOwner) tr("{name} is offered to {person}: theirs once they take it over.", "name" to e.name.trim(), "person" to person)
        else tr("{name} saved.", "name" to e.name.trim()))).trim()
}
