package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.ChatEvent
import dev.taskdesk.mobile.api.Reaction
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject

/** Emoji reactions on chat messages (web/reactions.ts): quick picks, optimistic toggles, and chip grouping. */
object Reactions {
    val QUICK_EMOJI = listOf("👍", "❤️", "😂", "🎉", "👀", "🙏", "✅")

    data class Pending(val emoji: String, val on: Boolean)
    data class Chip(val emoji: String, val count: Int, val mine: Boolean, val agent: Boolean)

    /** Toggles one reactor's emoji: `on` adds it once, `false` removes it (web/reactions.ts toggleReaction). */
    fun toggle(list: List<Reaction>?, emoji: String, by: String = "person", who: String? = null, on: Boolean, at: Double = 0.0): List<Reaction> {
        val rest = list.orEmpty().filterNot { it.emoji == emoji && it.by == by && (it.who ?: "") == (who ?: "") }
        return if (on) rest + Reaction(emoji = emoji, by = by, who = who, at = at) else rest
    }

    /** Applies optimistic local toggles on top of the server's reaction list. */
    fun applying(list: List<Reaction>?, pending: List<Pending>, who: String?): List<Reaction> {
        var cur = list.orEmpty()
        pending.forEachIndexed { i, p ->
            cur = toggle(cur, emoji = p.emoji, by = "person", who = who, on = p.on, at = i.toDouble())
        }
        return cur
    }

    /** One chip per emoji in order first used, with count and whether I or the agent reacted (web/reactions.ts reactionChips). */
    fun chips(list: List<Reaction>?, me: String?): List<Chip> {
        val out = mutableListOf<Chip>()
        for (r in list.orEmpty()) {
            val i = out.indexOfFirst { it.emoji == r.emoji }
            val isAgent = r.by == "agent"
            val isMine = !isAgent && (me == null || r.who == null || r.who == me)
            if (i >= 0) {
                val c = out[i]
                out[i] = c.copy(count = c.count + 1, mine = c.mine || isMine, agent = c.agent || isAgent)
            } else {
                out += Chip(emoji = r.emoji, count = 1, mine = isMine, agent = isAgent)
            }
        }
        return out
    }
}

/** Agent references at the top of an assistant message (`[On: …]` and `[Replying to …]\n> …`) and reverse reply links (web/cite.ts). */
object Cites {
    data class Split(val on: String?, val quote: Quote?, val body: String)
    data class Resolved(val on: String?, val quote: Quote?, val sourceId: String?, val body: String)

    private val ON_HEAD = Regex("""^\[On: ([^\]\n]{1,80})\]\n+""")
    private val REPLY_HEAD = Regex("""^\[Replying to [^\]\n]*\]\n(?:>[^\n]*\n?)+""")
    private val STRIP_MARKS = Regex("""[*_`>#]""")
    private val SPACES = Regex("""\s+""")
    private val TRAILING_ELLIPSIS = Regex("""\s*…$""")

    /** An agent message's work-item label, its quote and the rest (web/cite.ts splitCite). */
    fun split(text: String): Split {
        val m = ON_HEAD.find(text)
        val on = m?.groupValues?.get(1)?.trim()
        val rest = if (m != null) text.substring(m.range.last + 1) else text
        val (quote, body) = Quotes.split(rest)
        return Split(on = on, quote = quote, body = if (quote != null) body.trimStart() else rest)
    }

    fun normText(s: String): String =
        s.replace(REPLY_HEAD, "").replace(STRIP_MARKS, "").replace(SPACES, " ").trim().lowercase()

    /** The newest person message before `before` whose normalised text contains the quote's first words (web/cite.ts citedEvent). */
    fun citedEvent(events: List<ChatEvent>, quote: Quote, before: Int = events.size): ChatEvent? {
        val key = normText(quote.excerpt.replace(TRAILING_ELLIPSIS, "")).take(60)
        if (key.length < 3) return null
        val limit = minOf(before, events.size)
        for (i in limit - 1 downTo 0) {
            val e = events[i]
            if (e.kind == "user" && e.hidden == null && (e.by == null || e.by == "person" || e.by == "coordinator") && normText(e.text.orEmpty()).contains(key)) {
                return e
            }
        }
        return null
    }

    /** For each person message the agent cites: the agent messages that cite it, in order (web/cite.ts repliesTo). */
    fun repliesTo(events: List<ChatEvent>): Map<String, List<String>> {
        val out = linkedMapOf<String, MutableList<String>>()
        events.forEachIndexed { i, e ->
            if (e.kind != "assistant" || e.hidden != null || e.text.isNullOrEmpty()) return@forEachIndexed
            val quote = split(e.text).quote ?: return@forEachIndexed
            val src = citedEvent(events, quote, i) ?: return@forEachIndexed
            out.getOrPut(src.id) { mutableListOf() }.add(e.id)
        }
        return out
    }

    /** Precomputes every assistant message's citation metadata for rendering. */
    fun resolveAll(events: List<ChatEvent>, me: String?, nameOf: (String) -> String): Map<String, Resolved> {
        val out = linkedMapOf<String, Resolved>()
        events.forEachIndexed { i, e ->
            if (e.kind != "assistant" || e.hidden != null || e.text.isNullOrEmpty()) return@forEachIndexed
            val s = split(e.text)
            if (s.on == null && s.quote == null) return@forEachIndexed
            val src = s.quote?.let { citedEvent(events, it, i) }
            val shown = s.quote?.let { q ->
                if (src == null) q
                else {
                    val mine = src.kind == "user" && (src.person == null || src.person == me)
                    q.copy(who = if (mine) "my message" else "${nameOf(src.person.orEmpty())}'s message")
                }
            }
            out[e.id] = Resolved(on = s.on, quote = shown, sourceId = src?.id, body = s.body)
        }
        return out
    }
}

/** Markdown as plain words to speak aloud (web/Chat.tsx speakable). */
object MessageSpeech {
    private val FENCED = Regex("""```[\s\S]*?```""")
    private val LINKS = Regex("""\[([^\]]*)\]\([^)]*\)""")
    private val MARKS = Regex("""[`*_#>|~]""")
    private val SPACES = Regex("""\s+""")

    fun speakable(md: String): String =
        Cites.split(md).body
            .replace(FENCED, " ")
            .replace(LINKS, "$1")
            .replace(MARKS, "")
            .replace(SPACES, " ")
            .trim()
}

/** Links offered by the agent (cards first, then recent messages), matching web/LinkPicker.tsx taskLinks. */
object ChatLinks {
    data class Item(val label: String, val url: String, val host: String)

    private val LINK_RE = Regex("""\[([^\]]+)\]\((https?://[^)\s]+)\)|(https?://[^\s)<>"'`]+)""")
    private val TRAILING_PUNCT = Regex("""[.,;:]+$""")
    private val SCHEME = Regex("""^https?://""")

    fun extract(events: List<ChatEvent>): List<Item> {
        val seen = linkedSetOf<String>()
        val out = mutableListOf<Item>()
        fun add(label: String, url: String) {
            if (url.isEmpty() || !seen.add(url)) return
            val stripped = url.replace(SCHEME, "")
            val host = stripped.substringBefore('/')
            val clean = label.trim().ifEmpty { stripped.take(60) }
            out += Item(label = clean, url = url, host = host)
        }
        for (ev in events.asReversed()) {
            if (ev.kind == "ask" || ev.kind == "done") {
                for (l in ev.links.orEmpty()) add(l.label, l.url)
            }
        }
        for (ev in events.takeLast(40).asReversed()) {
            val text = when (ev.kind) {
                "assistant" -> ev.text.orEmpty()
                "ask" -> ev.question.orEmpty() + "\n" + ev.context.orEmpty()
                "done" -> ev.summary.orEmpty()
                else -> continue
            }
            for (m in LINK_RE.findAll(text)) {
                val rawUrl = m.groupValues[2].ifEmpty { m.groupValues[3] }
                val url = rawUrl.replace(TRAILING_PUNCT, "")
                val label = m.groupValues[1]
                add(label, url)
            }
        }
        return out
    }
}

/** Restores a queued message back into the reply box (its text and quote). */
object QueuedEdit {
    data class Restored(val text: String, val quote: Quote?, val sourceId: String)

    fun restore(raw: String, events: List<ChatEvent>, eventId: String): Restored {
        val (whole, _) = Attachments.split(raw)
        val (quote, rest) = Quotes.split(whole)
        val (unpicked, _) = Picks.split(rest)
        val body = unpicked.trim()
        val srcId = quote?.let { q ->
            Quotes.sourceOf(events.filter { it.kind == "user" || it.kind == "assistant" }, q, eventId)?.id
        }.orEmpty()
        return Restored(text = body, quote = quote, sourceId = srcId)
    }
}

/** Fallback JSON built from slim tool fields when `/events/:id/input` is unavailable (offline / demo). */
object ToolInputJson {
    private val pretty = Json { prettyPrint = true }

    fun fallback(e: ChatEvent): String {
        if (!e.args.isNullOrBlank()) return e.args
        val obj = buildJsonObject {
            if (!e.cmd.isNullOrBlank()) put("command", JsonPrimitive(e.cmd))
            val seen = mutableSetOf<String>()
            if (!e.cmd.isNullOrBlank()) seen += "command"
            for (row in e.kv.orEmpty()) {
                if ((row.d ?: 0) == 0 && seen.add(row.k)) {
                    put(row.k, JsonPrimitive(ToolGroups.rowText(row)))
                }
            }
        }
        return pretty.encodeToString(kotlinx.serialization.json.JsonObject.serializer(), obj)
    }
}
