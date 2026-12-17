package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.UsageSummary
import java.text.DecimalFormatSymbols
import java.text.NumberFormat
import java.time.Instant
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale
import kotlin.math.roundToInt
import kotlin.math.roundToLong

/** The AI cost page's words and numbers, the same rules as web/Usage.tsx (and the iPhone's UsageReport.swift). */
object UsageRules {
    val VENDOR_NAME = mapOf("claude" to "Anthropic", "openai" to "OpenAI", "google" to "Google")
    /** The vendor of a provider kind's plans (web `VENDOR_OF`). */
    val VENDOR_OF = mapOf("claude" to "claude", "codex" to "openai", "antigravity" to "google")
    /** The row of a vendor whose plans are still being read and that has no row yet (web `VENDOR_ROW`). */
    val VENDOR_ROW = mapOf("claude" to ("claude" to "Claude"), "openai" to ("codex" to "OpenAI Codex"), "google" to ("antigravity" to "Google Antigravity"))

    /** The vendors whose plans are still being read, in Actual cost (List price needs no plans): until they are in, their
     *  rows, the totals and everything split by what was paid show as loading instead of numbers without them. */
    fun waiting(s: UsageSummary, actual: Boolean): Set<String> = when {
        !actual -> emptySet()
        // Older servers only flag the whole lookup. Mask costs, but add no speculative provider rows.
        s.plansPending && s.plansLoading.isEmpty() -> VENDOR_ROW.keys
        else -> s.plansLoading.toSet()
    }

    /** A provider row whose cost is not known yet. */
    fun loading(pv: UsageSummary.Provider, waiting: Set<String>): Boolean = VENDOR_OF[pv.kind]?.let { it in waiting } ?: false

    /** The vendors still being read that have no row yet: a loading row each (kind, label), in the vendors' order. */
    fun loadingRows(s: UsageSummary, waiting: Set<String>): List<Pair<String, String>> =
        listOf("claude", "openai", "google").filter { v -> v in s.plansLoading && v in waiting && s.providers.none { VENDOR_OF[it.kind] == v } }.mapNotNull { VENDOR_ROW[it] }
    /** How many tasks show before "Show more". */
    const val TASKS_FIRST = 5

    fun money(x: Double): String = when {
        x >= 1000 -> "$" + String.format(Locale.US, "%,d", x.roundToLong())
        x == Math.rint(x) -> "$" + x.roundToLong()
        else -> "$" + String.format(Locale.US, "%.2f", x)
    }
    fun pct(x: Double): String = "${(x * 100).roundToInt()} %"

    /** A day in the app's language, like the web's `toLocaleDateString(uiLocale())`. */
    fun dateText(ms: Double, zone: ZoneId = ZoneId.systemDefault()): String =
        DateTimeFormatter.ofLocalizedDate(FormatStyle.SHORT).withLocale(I18n.locale).format(Instant.ofEpochMilli(ms.toLong()).atZone(zone))

    /** The badge of a provider row. */
    fun paidAs(p: UsageSummary.Provider): String = when (p.paidAs) {
        "perUse" -> tr("Pay per use")
        "mixed" -> tr("Plan + per use")
        "local" -> tr("Local")
        else -> tr("Subscription")
    }

    /** A provider's cost: Free for a local model. */
    fun cost(p: UsageSummary.Provider): String = if (p.paidAs == "local") tr("Free") else money(p.cost)

    /** The Claude row needs a plan nobody knows yet (picked on the web). */
    fun planUnknown(s: UsageSummary, kind: String): Boolean =
        kind == "claude" && s.fees.any { (it.vendor ?: "claude") == "claude" && it.plan == null } && s.plans["claude"]?.error == null

    /** What may be wrong with the plan prices (web `planNotes`): a vendor's page that can't be read, an old price list,
     *  Claude accounts without a known plan. Empty when all is well: then the page shows no note. */
    fun planNotes(s: UsageSummary): List<String> {
        val loading = waiting(s, actual = true)
        val used = s.fees.map { it.vendor ?: "claude" }.distinct().filter { it !in loading }
        val notes = used.filter { s.plans[it]?.error != null }.map { v ->
            tr("Plan prices can't be read from {source} right now ({error}). {vendor} subscriptions don't count until an update fixes it.", "source" to (s.plans[v]?.source ?: v), "error" to s.plans[v]?.error, "vendor" to (VENDOR_NAME[v] ?: v))
        }.toMutableList()
        for (v in used) {
            val p = s.plans[v]?.takeIf { it.stale } ?: continue
            val at = p.fetched ?: continue
            notes += tr("Prices from {date}, the pricing page could not be read ({source}). {vendor} subscriptions count at the last known prices.", "date" to dateText(at), "source" to p.source, "vendor" to (VENDOR_NAME[v] ?: v))
        }
        if ("claude" !in loading && planUnknown(s, "claude")) notes += if (s.feesEditable) tr("Anthropic doesn't tell Taskdesk the plan of some Claude accounts. Pick it for each, so the page knows what you pay.")
        else tr("Anthropic doesn't tell Taskdesk the plan of some Claude accounts. An admin can pick it here.")
        return notes
    }

    /** The Claude accounts whose plan the person may pick here (web Usage.tsx `editable`): only where they may set plans
     *  and the price list reads, and not those whose plan Anthropic says. */
    fun editable(s: UsageSummary): List<UsageSummary.Fee> =
        if (!s.feesEditable || s.plans["claude"]?.error != null) emptyList() else s.fees.filter { (it.vendor ?: "claude") == "claude" && it.source != "api" }

    /** The tasks the page lists: those that cost something, the first five unless all are shown. */
    fun tasks(s: UsageSummary, all: Boolean): List<UsageSummary.Share> {
        val list = s.perTask.filter { it.cost > 0 }
        return if (all) list else list.take(TASKS_FIRST)
    }

    /** Per person only for an admin with several people (as on the web). */
    fun people(s: UsageSummary): List<UsageSummary.Share> = if (s.scope == "all" && s.perPerson.size > 1) s.perPerson else emptyList()

    /** Per person as who worked when (a row of days per person) when the server sends tokens per person and day;
     *  older servers send none and keep the share rows (as on the web). */
    fun whoWhen(s: UsageSummary): Boolean = people(s).isNotEmpty() && s.perDay.any { it.tokensByPerson != null }

    /** Tokens short, like the web's compact numbers: 950, 1.2K, 12K, 3.4M, 1M, 1.2B (one decimal below 10 of a unit). */
    fun tokens(n: Double): String {
        if (n < 999.5) return n.roundToLong().toString()
        val units = listOf(1e3 to "K", 1e6 to "M", 1e9 to "B")
        var i = units.indexOfLast { n >= it.first }.coerceAtLeast(0)
        // 999,960 is "1M", not "1000K".
        if (i < units.size - 1 && Math.rint(n / units[i].first) >= 1000) i++
        val v = n / units[i].first
        val one = Math.rint(v * 10) / 10
        if (one < 10 && one != Math.rint(one)) return String.format(Locale.US, "%.1f", one).replace('.', DecimalFormatSymbols.getInstance(I18n.locale).decimalSeparator) + units[i].second
        return Math.rint(v).roundToLong().toString() + units[i].second
    }

    /** The biggest day of any one person: one scale for everyone, so rows compare by eye. */
    fun tokenMax(s: UsageSummary): Double = s.perDay.flatMap { (it.tokensByPerson ?: emptyMap()).values }.maxOrNull()?.takeIf { it > 0 } ?: 1.0

    /** How strong a day's cell is (0…1): a square root keeps small days visible next to a big one, a day with any use
     *  is at least 18 %, an empty day 0 (a faint square). */
    fun level(n: Double, max: Double): Double = if (n > 0) 0.18 + 0.82 * Math.sqrt(minOf(n, max) / max) else 0.0

    /** The days a person used any tokens. */
    fun activeDays(s: UsageSummary, id: String): Int = s.perDay.count { (it.tokensByPerson?.get(id) ?: 0.0) > 0 }

    /** A person's colour: theirs from people.json, else the web's calm colour for the id (web/team.ts `personColor`). */
    val PERSON_PALETTE = listOf("#6366f1", "#0ea5e9", "#10b981", "#f59e0b", "#ec4899", "#8b5cf6", "#14b8a6", "#ef4444")
    fun personHex(id: String, own: String?): String {
        if (own != null && own.length == 7 && own.startsWith("#") && own.drop(1).toLongOrNull(16) != null) return own
        var h = 0L
        for (c in id) h = (h * 31 + c.code) and 0xFFFFFFFFL
        return PERSON_PALETTE[(h % PERSON_PALETTE.size).toInt()]
    }

    /** "Mon 14 Dec" in the app's language (a cell's read-out). */
    fun dayName(d: String): String = runCatching { LocalDate.parse(d).format(DateTimeFormatter.ofPattern("EEE d MMM", I18n.locale)) }.getOrDefault(d)

    /** One cell read out (the web's tip): "Mon 14 Dec · Alice: 12K tokens · $3.20 at API prices", or "…: nothing". */
    fun cellText(d: UsageSummary.Day, p: UsageSummary.Share, listPrice: Boolean = true): String {
        val n = d.tokensByPerson?.get(p.id) ?: 0.0
        return if (n > 0) tr(if (listPrice) "{day} · {person}: {tokens} tokens · {cost} at API prices" else "{day} · {person}: {tokens} tokens · {cost}", "day" to dayName(d.day), "person" to p.label, "tokens" to tokens(n), "cost" to money(d.byPerson[p.id] ?: 0.0))
        else tr("{day} · {person}: nothing", "day" to dayName(d.day), "person" to p.label)
    }

    /** A person's row read out (the web's tip on the total). */
    fun personText(s: UsageSummary, p: UsageSummary.Share, listPrice: Boolean = true): String =
        tr(if (listPrice) "{tokens} tokens on {n} of {days} days · {cost} at API prices, {share} of the work" else "{tokens} tokens on {n} of {days} days · {cost}, {share} of the cost", "tokens" to NumberFormat.getIntegerInstance(I18n.locale).format(p.tokens.roundToLong()), "n" to activeDays(s, p.id), "days" to s.perDay.size, "cost" to money(p.cost), "share" to pct(p.share))

    /** Today as the ledger's day (UTC), outlined in the strip. */
    fun today(now: Instant = Instant.now()): String = now.atZone(ZoneOffset.UTC).toLocalDate().toString()

    /** The day's split, read out by TalkBack (the web's hover tip): "12-10: $3.69 · Claude $3.18 · …". */
    fun dayText(d: UsageSummary.Day, s: UsageSummary): String =
        (listOf(d.day.takeLast(5) + ": " + money(d.cost)) + s.providers.filter { (d.byProvider[it.kind] ?: 0.0) > 0 }.map { "${it.label} ${money(d.byProvider.getValue(it.kind))}" }).joinToString(" · ")

    /** `YYYY-MM` of now (UTC, like the ledger's days) and the month `by` steps away. */
    fun monthOf(now: Instant = Instant.now()): String = YearMonth.from(now.atZone(ZoneOffset.UTC)).toString()
    fun shiftMonth(m: String, by: Int): String = YearMonth.parse(m).plusMonths(by.toLong()).toString()
    /** The month's name in the app's language ("December 2026"). */
    fun monthName(m: String): String = YearMonth.parse(m).format(DateTimeFormatter.ofPattern("LLLL yyyy", I18n.locale))
}
