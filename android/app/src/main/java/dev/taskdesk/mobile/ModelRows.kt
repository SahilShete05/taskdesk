package dev.taskdesk.mobile

import android.content.Context
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json

/**
 * The model picker's rules, the same as the web's (web/modelpicker.ts `rowsFor`, `initialTab`, `kindTags`): which rows
 * the ♥ tab, a provider tab or a search shows. Every case of web/modelpicker.cases.json runs in ModelRowsTest (and in
 * the web and iPhone tests): change them together. Pure, except the recent picks kept on this phone.
 */
object ModelRows {
    /** The ♥ tab's id (the web's FAV). */
    const val FAV = "★"
    /** Rows of a provider tab before "Show more". */
    const val SHOWN = 8

    @Serializable data class Pick(val provider: String, val model: String)
    @Serializable data class Provider(val id: String, val name: String = "", val kind: String, val ready: Boolean? = null, val agent: String? = null)
    @Serializable data class Model(val provider: String, val id: String, val label: String? = null, val isDefault: Boolean? = null)

    /** A row: a model (or Automatic, provider "auto") or "Show more" (`kind` "more", `open`). */
    @Serializable data class Row(
        val kind: String,
        val provider: String,
        val id: String = "",
        val label: String = "",
        val isDefault: Boolean? = null,
        val typed: Boolean? = null,
        val recent: Boolean? = null,
        val open: Boolean? = null,
    ) {
        val isModel get() = kind == "model"
        /** A list key: a typed row and a listed row of the same id differ. */
        val key get() = "$kind:${if (typed == true) "t" else ""}$provider/$id"
        /** For the cases: a missing flag is false. */
        fun norm() = copy(isDefault = isDefault == true, typed = typed == true, recent = recent == true, open = open == true)
    }

    private val AUTO = Row("model", "auto", "auto", "Automatic") // i18n-ignore: translated where shown

    /** Providers of the same kind (two OpenRouter keys) share a logo; each gets a small number. ACP agents: per agent. */
    fun kindTags(ps: List<Provider>): Map<String, String> {
        fun key(p: Provider) = if (p.kind == "acp") "acp:${p.agent ?: ""}" else p.kind
        val out = mutableMapOf<String, String>()
        for (p in ps) {
            val same = ps.filter { key(it) == key(p) }
            if (same.size > 1) out[p.id] = (same.indexOfFirst { it.id == p.id } + 1).toString()
        }
        return out
    }

    /** The logo of a provider: an ACP agent's own, else its kind's (web api.ts `logoKey`). */
    fun logoKey(p: Provider): String = if (p.kind == "acp" && !p.agent.isNullOrEmpty()) p.agent else p.kind

    fun initialTab(providers: List<Provider>, favs: List<Pick>, recents: List<Pick> = emptyList(), current: Pick, only: String? = null, auto: Boolean = false): String {
        if (only != null) return only
        val cur = providers.firstOrNull { it.id == current.provider }
        if (cur != null && cur.ready == false) return cur.id
        if (favs.isNotEmpty() || recents.isNotEmpty() || (auto && current.provider == "auto")) return FAV
        return cur?.id ?: providers.firstOrNull()?.id ?: FAV
    }

    private val TYPED = Regex("^[A-Za-z0-9_.:/@-]+$")

    fun rows(models: List<Model>, providers: List<Provider>, favs: List<Pick>, recents: List<Pick> = emptyList(), tab: String, q: String, open: Set<String>, auto: Boolean, current: Pick): List<Row> {
        val ids = providers.map { it.id }.toSet()
        val order = providers.withIndex().associate { it.value.id to it.index }
        fun isFav(provider: String, id: String) = favs.any { it.provider == provider && it.model == id }
        val defaults = models.filter { it.isDefault == true && it.id.isNotEmpty() }.map { it.provider }.toSet()
        val allModels = models.filter { it.provider in ids }
        val list = allModels.filter { it.id.isNotEmpty() || it.provider !in defaults }
        fun kindOf(id: String) = providers.firstOrNull { it.id == id }?.kind
        fun isAntigravity(id: String) = kindOf(id) == "antigravity"
        fun row(m: Model): Row {
            val d = m.isDefault == true || (m.id.isEmpty() && m.provider in defaults)
            return Row("model", m.provider, m.id, if (m.label.isNullOrEmpty()) m.id else m.label, isDefault = if (d) true else null)
        }
        if (SearchMatch.terms(q).isNotEmpty()) {
            fun name(id: String) = providers.firstOrNull { it.id == id }?.name ?: id
            val hits = list.mapNotNull { m ->
                SearchMatch.score(listOf(m.label ?: "", m.id, name(m.provider), kindOf(m.provider), m.provider), q)?.let { m to it }
            }
                .sortedWith(compareBy({ it.second }, { !isFav(it.first.provider, it.first.id) }))
                .take(60)
                .map { row(it.first) }
            val autoRow = if (auto && SearchMatch.matches(listOf(tr("Automatic"), "automatic", "auto"), q)) listOf(AUTO) else emptyList()
            // A typed id the lists do not have: on the provider in view (or the current model's), never Claude.
            val target = if (tab != FAV && tab != "claude") tab else if (current.provider != "claude" && current.provider in ids) current.provider else null
            val raw = q.trim()
            val typed = if (target != null && !isAntigravity(target) && TYPED.matches(raw) && list.none { it.provider == target && it.id == raw } && kindOf(target) != "claude")
                listOf(Row("model", target, raw, "Use “$raw”", typed = true)) // i18n-ignore: an id
            else emptyList()
            return autoRow + hits + typed
        }
        if (tab == FAV) {
            val favRows = favs.withIndex()
                .filter { (_, f) -> f.provider in ids && (!isAntigravity(f.provider) || allModels.any { it.provider == f.provider && it.id == f.model }) }
                .map { (i, f) -> Triple(f, i, allModels.indexOfFirst { it.provider == f.provider && it.id == f.model }.takeIf { it >= 0 }) }
                .sortedWith(compareBy({ order[it.first.provider] ?: 0 }, { it.third ?: (1_000_000 + it.second) }))
                .map { (f, _, m) -> if (m != null) row(allModels[m]) else Row("model", f.provider, f.model, f.model) }
            // Then, per provider that is ready, its last used model and its recommended one (when not shown already).
            val seen = favRows.map { "${it.provider}\u0000${it.id}" }.toMutableSet()
            val more = mutableListOf<Row>()
            fun add(r: Row) { if (seen.add("${r.provider}\u0000${r.id}")) more += r }
            for (p in providers) {
                if (p.ready == false) continue
                val last = recents.firstOrNull { it.provider == p.id }
                if (last != null) {
                    val m = allModels.firstOrNull { it.provider == p.id && it.id == last.model }
                    if (m != null) add(row(m).copy(recent = true))
                    else if (!isAntigravity(p.id)) add(Row("model", p.id, last.model, last.model, recent = true))
                }
                list.firstOrNull { it.provider == p.id && (it.isDefault == true || it.id.isEmpty()) }?.let { add(row(it)) }
            }
            return (if (auto) listOf(AUTO) else emptyList()) + favRows + more
        }
        val mine = list.filter { it.provider == tab }
        val sorted = mine.filter { it.isDefault == true } + mine.filter { it.isDefault != true && isFav(it.provider, it.id) } + mine.filter { it.isDefault != true && !isFav(it.provider, it.id) }
        if (sorted.size <= SHOWN + 1) return sorted.map(::row)
        // The current model stays visible when folded.
        val isOpen = tab in open || sorted.indexOfFirst { it.provider == current.provider && it.id == current.model } >= SHOWN
        return (if (isOpen) sorted else sorted.take(SHOWN)).map(::row) + Row("more", tab, open = isOpen)
    }

    // ---- The last picks on this phone, newest first (the ♥ tab shows each provider's last one) ----
    private const val KEY = "model-recent"
    private val listOfPicks = ListSerializer(Pick.serializer())
    private fun prefs(ctx: Context) = ctx.applicationContext.getSharedPreferences("behavior", 0)
    fun recents(ctx: Context): List<Pick> = runCatching { Json.decodeFromString(listOfPicks, prefs(ctx).getString(KEY, null) ?: "[]") }.getOrDefault(emptyList())
    fun saveRecent(ctx: Context, p: Pick) {
        if (p.provider == "auto") return
        prefs(ctx).edit().putString(KEY, Json.encodeToString(listOfPicks, nextRecents(recents(ctx), p))).apply()
    }
    /** Newest first, each once, at most 20; Automatic never (pure, tested). */
    fun nextRecents(was: List<Pick>, p: Pick): List<Pick> = if (p.provider == "auto") was else (listOf(p) + was.filter { it != p }).take(20)
}
