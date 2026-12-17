package dev.taskdesk.mobile

import java.text.Normalizer

/**
 * One search rule for every list in Taskdesk (docs/search.md), the port of web/search.ts: fold, terms, matches, score
 * and highlight. SearchMatchTest runs every case of web/search.cases.json, the same cases the web and the iPhone run;
 * change the three together. Offsets are UTF-16 units (Kotlin strings), like the web's and the iPhone's.
 */
object SearchMatch {
    /** The folded text and, for every UTF-16 unit of it, where its original character starts and ends. */
    class FoldMap(val text: String, val from: IntArray, val to: IntArray)

    /** A highlight: [start, end) in the original text. */
    data class Hit(val start: Int, val end: Int)

    /** Letters that do not come apart under NFD, and the final sigma (web/search.ts SPECIAL). */
    private val SPECIAL = mapOf(
        0xDF to "ss", 0x1E9E to "ss", 0xE6 to "ae", 0xC6 to "ae", 0x153 to "oe", 0x152 to "oe", 0xF8 to "o", 0xD8 to "o",
        0x142 to "l", 0x141 to "l", 0x111 to "d", 0x110 to "d", 0xF0 to "d", 0xD0 to "d", 0xFE to "th", 0xDE to "th",
        0x131 to "i", 0x130 to "i", 0x3C2 to "σ",
    )

    /** The combining accents NFD splits off Latin, Greek and Cyrillic letters; only these are dropped. */
    private fun isAccent(u: Int) = u in 0x300..0x36F

    /** Whitespace, the same list on every platform (Kotlin's isWhitespace leaves out the no-break spaces). */
    fun isSpace(u: Int): Boolean =
        u == 0x20 || u in 0x09..0x0D || u == 0x85 || u == 0xA0 || u == 0x1680 || u in 0x2000..0x200A ||
            u == 0x2028 || u == 0x2029 || u == 0x202F || u == 0x205F || u == 0x3000 || u == 0xFEFF

    /** Quote marks that make a phrase: " and the ones a phone keyboard types (“ ” „). */
    private fun isQuote(c: Char) = c == '"' || c == '“' || c == '”' || c == '„'

    /** One character (a code point) folded: accents off, special letters spelled out, lower case. */
    private fun foldCodePoint(cp: Int): String {
        SPECIAL[cp]?.let { return it }
        if (isSpace(cp)) return " "
        val one = String(Character.toChars(cp))
        val d = Normalizer.normalize(one, Normalizer.Form.NFD)
        val bare = StringBuilder()
        var removed = false
        var k = 0
        while (k < d.length) {
            val c = d.codePointAt(k)
            if (isAccent(c)) removed = true else bare.appendCodePoint(c)
            k += Character.charCount(c)
        }
        val base = if (removed) bare.toString() else one
        val out = StringBuilder()
        k = 0
        while (k < base.length) {
            val c = base.codePointAt(k)
            out.append(SPECIAL[c] ?: String(Character.toChars(c)).lowercase())
            k += Character.charCount(c)
        }
        return out.toString()
    }

    /** `fold` with the way back to the original (web/search.ts foldMap). */
    fun foldMap(s: String, collapseSpaces: Boolean = false): FoldMap {
        val text = StringBuilder()
        val from = ArrayList<Int>()
        val to = ArrayList<Int>()
        var i = 0
        while (i < s.length) {
            val cp = s.codePointAt(i)
            val end = i + Character.charCount(cp)
            val out = foldCodePoint(cp)
            if (out.isEmpty()) {
                // A lone accent: it belongs to the letter before it.
                if (from.isNotEmpty()) {
                    val last = from.last()
                    var k = from.size - 1
                    while (k >= 0 && from[k] == last) { to[k] = end; k-- }
                }
            } else if (collapseSpaces && out == " " && text.lastOrNull() == ' ') {
                to[to.lastIndex] = end
            } else {
                repeat(out.length) { from.add(i); to.add(end) }
                text.append(out)
            }
            i = end
        }
        return FoldMap(text.toString(), from.toIntArray(), to.toIntArray())
    }

    /** Case- and accent-insensitive form (web/search.ts fold). */
    fun fold(s: String): String = foldMap(s).text

    /** The query's terms, folded: split on whitespace; a "quoted phrase" (also “…” or „…“) is one term. */
    fun terms(q: String): List<String> {
        val f = fold(q)
        val out = ArrayList<String>()
        var i = 0
        while (i < f.length) {
            val c = f[i]
            if (c == ' ') { i++; continue }
            if (isQuote(c)) {
                var j = i + 1
                while (j < f.length && !isQuote(f[j])) j++
                val phrase = f.substring(i + 1, j).split(' ').filter { it.isNotEmpty() }.joinToString(" ")
                if (phrase.isNotEmpty()) out.add(phrase)
                i = j + 1
                continue
            }
            var j = i
            while (j < f.length && f[j] != ' ' && !isQuote(f[j])) j++
            out.add(f.substring(i, j))
            i = j
        }
        return out
    }

    /** Whether `term` occurs in `text` where a word starts: at the start or after a non-letter, non-digit. */
    private fun startsWord(text: String, term: String): Boolean {
        var i = text.indexOf(term)
        while (i >= 0) {
            if (i == 0 || !Character.isLetterOrDigit(text[i - 1])) return true
            i = text.indexOf(term, i + 1)
        }
        return false
    }

    /** Whether every term of `q` is in at least one of the fields, in any order. An empty query matches everything. */
    fun matches(fields: List<String?>, q: String): Boolean = matchesTerms(fields, terms(q))

    fun matchesTerms(fields: List<String?>, t: List<String>): Boolean {
        if (t.isEmpty()) return true
        val fs = fields.map { foldMap(it.orEmpty(), collapseSpaces = true).text }
        return t.all { w -> fs.any { it.contains(w) } }
    }

    fun matches(field: String, q: String): Boolean = matches(listOf(field), q)

    /**
     * How well a row matches, lower is better; null when it does not (web/search.ts score): 0 the first field is the
     * query, 1 it starts with it, 2 every term starts a word of the first field, 3 every term is in the first field,
     * 4 every term starts a word of some field, 5 found anywhere. An empty query scores 0.
     */
    fun score(fields: List<String?>, q: String): Int? {
        val t = terms(q)
        if (t.isEmpty()) return 0
        val fs = fields.map { foldMap(it.orEmpty(), collapseSpaces = true).text }
        if (!t.all { w -> fs.any { it.contains(w) } }) return null
        val first = fs.firstOrNull().orEmpty()
        val whole = t.joinToString(" ")
        val flat = first.split(' ').filter { it.isNotEmpty() }.joinToString(" ")
        if (flat == whole) return 0
        if (flat.startsWith(whole)) return 1
        if (t.all { startsWord(first, it) }) return 2
        if (t.all { first.contains(it) }) return 3
        if (t.all { w -> fs.any { startsWord(it, w) } }) return 4
        return 5
    }

    fun score(field: String, q: String): Int? = score(listOf(field), q)

    /** Where the terms of `q` are in `text`: merged [start, end) ranges of the original text, in order. */
    fun highlight(text: String, q: String): List<Hit> {
        val t = terms(q)
        if (t.isEmpty() || text.isEmpty()) return emptyList()
        val m = foldMap(text, collapseSpaces = true)
        val found = ArrayList<Hit>()
        for (w in t) {
            var i = m.text.indexOf(w)
            while (i >= 0) {
                found.add(Hit(m.from[i], m.to[i + w.length - 1]))
                i = m.text.indexOf(w, i + w.length)
            }
        }
        found.sortWith(compareBy<Hit> { it.start }.thenBy { it.end })
        val out = ArrayList<Hit>()
        for (r in found) {
            val last = out.lastOrNull()
            if (last != null && r.start <= last.end) out[out.size - 1] = Hit(last.start, maxOf(last.end, r.end))
            else out.add(r)
        }
        return out
    }

    /** The rows that match, in their own order (chats, to-dos, the archive). */
    fun <T> filter(items: List<T>, q: String, fields: (T) -> List<String?>): List<T> {
        val t = terms(q)
        return if (t.isEmpty()) items else items.filter { matchesTerms(fields(it), t) }
    }

    /** The rows that match, best first; equal scores keep their order (pickers). */
    fun <T> rank(items: List<T>, q: String, fields: (T) -> List<String?>): List<T> {
        if (terms(q).isEmpty()) return items
        return items.mapIndexedNotNull { i, it -> score(fields(it), q)?.let { s -> Triple(it, s, i) } }
            .sortedWith(compareBy<Triple<T, Int, Int>> { it.second }.thenBy { it.third })
            .map { it.first }
    }
}
