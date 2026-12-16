package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.BotStats

/** The Bots section's groups (ios/Taskdesk/TaskListView.swift `botGroups`). Pure, tested. */
object Bots {
    private fun company(b: BotStats) = b.bot.company.orEmpty().trim()
    private fun personal(b: BotStats) = company(b).lowercase() == "personal"
    private fun assistant(b: BotStats) = b.channel == "whatsapp"
    private fun fixed(b: BotStats) = b.channel != null

    /** Personal (the assistant, Inbox manager and Bots of the company "Personal"), the companies A-Z, then Other; one unnamed group while
     *  no Bot has a company. */
    fun groups(bots: List<BotStats>): List<Pair<String, List<BotStats>>> {
        if (bots.isEmpty()) return emptyList()
        val plain = bots.filterNot(::fixed)
        val names = plain.filterNot(::personal).map(::company).filter { it.isNotEmpty() }.distinct().sortedBy { it.lowercase() }
        if (names.isEmpty() && plain.none(::personal)) return listOf("" to bots)
        val out = mutableListOf("Personal" to (bots.filter(::fixed) + plain.filter(::personal)))
        names.forEach { n -> out += n to plain.filter { company(it) == n } }
        out += "Other" to plain.filter { company(it).isEmpty() }
        return out.filter { it.second.isNotEmpty() }
    }

    /** The Bot's state in one line, in the app's language. */
    fun state(b: BotStats, now: Double = System.currentTimeMillis().toDouble()): String = when {
        b.channel == "inbox" && b.stuck != null -> tr("Stuck: {why}", "why" to b.stuck.why)
        b.channel == "inbox" && b.working -> tr("Working")
        b.channel == "inbox" -> tr("In your Inbox · {n} waiting", "n" to (b.ib?.waiting ?: 0))
        b.needsYou -> tr("Needs you")
        b.stuck != null -> tr("Stuck: {why}", "why" to b.stuck.why)
        b.working -> tr("Working")
        b.nextWake != null && b.nextWake > now -> tr("Next wake {when}", "when" to RemindTimes.text(b.nextWake.toLong()))
        else -> tr("Idle")
    }

    /** A folder of the Bots screen's tree: a project (`bot.company`) or a team under it (`bot.unit`, up to 3 levels).
     *  `key` is unique and stable (the lower-case path), for folding; `name` as typed. */
    data class Folder(val key: String, val name: String, val depth: Int, val bots: List<BotStats>, val kids: List<Folder>) {
        /** Every Bot in this folder and its subfolders. */
        val count: Int get() = bots.size + kids.sumOf { it.count }
    }

    /** The folder of Bots without a project (shown as "No project", last). */
    const val NO_PROJECT_KEY = "p:"

    /** One row of the Bots screen: a folder's head (folded or not) or a Bot at a depth. */
    sealed class Row {
        data class Head(val folder: Folder, val folded: Boolean) : Row()
        data class Bot(val bot: BotStats, val depth: Int) : Row()
    }

    private class Node(val key: String, val name: String, val depth: Int) {
        val bots = mutableListOf<BotStats>()
        val kids = mutableListOf<Node>()
        fun kid(part: String): Node = kids.firstOrNull { it.name.equals(part, ignoreCase = true) }
            ?: Node(key + "/" + part.lowercase(), part, depth + 1).also { kids += it }
        fun build(): Folder = Folder(key, name, depth, bots.toList(), kids.sortedBy { it.name.lowercase() }.map { it.build() })
    }

    /**
     * The Bots screen's tree (the desktop sidebar's): one folder per project (`bot.company`, trimmed), A-Z, then the
     * Bots without one under "No project" ([NO_PROJECT_KEY], name ""); inside each, the teams of `bot.unit` split on
     * "/" (up to 3 levels) as subfolders A-Z. A folder's own Bots come before its subfolders. While no Bot has a
     * project, there is no project level: the teams and the Bots sit at the top. Pure, tested.
     */
    fun tree(bots: List<BotStats>, empty: List<String> = emptyList()): List<Folder> {
        val projects = mutableListOf<Node>()
        val none = Node(NO_PROJECT_KEY, "", 0)
        fun insert(path: String): Node {
            val c = path.substringBefore(BotBoard.sep)
            var node = if (c.isEmpty()) none else projects.firstOrNull { it.name.equals(c, ignoreCase = true) }
                ?: Node("p:" + c.lowercase(), c, 0).also { projects += it }
            for (part in path.split(BotBoard.sep).drop(1).take(3)) node = node.kid(part)
            return node
        }
        bots.forEach { insert(BotBoard.path(it)).bots += it }
        empty.forEach { insert(it) }
        val out = projects.sortedBy { it.name.lowercase() }.map { it.build() }
        val loose = none.build()
        return if (loose.count > 0 || loose.kids.isNotEmpty()) out + loose else out
    }

    /** True while no Bot has a project: the screen shows the "No project" folder's content at the top, without its head. */
    fun flat(tree: List<Folder>): Boolean = tree.size == 1 && tree[0].key == NO_PROJECT_KEY

    /** The rows the screen shows: each folder's head, then (unless folded) its Bots and subfolders; Bots one step in. */
    fun rows(tree: List<Folder>, folded: Set<String>): List<Row> {
        val out = mutableListOf<Row>()
        fun walk(f: Folder, shift: Int) {
            val shut = f.key in folded
            out += Row.Head(f.copy(depth = f.depth + shift), shut)
            if (shut) return
            f.bots.forEach { out += Row.Bot(it, f.depth + shift + 1) }
            f.kids.forEach { walk(it, shift) }
        }
        if (flat(tree)) {
            // No projects: the loose Bots first, then the teams one level up.
            tree[0].bots.forEach { out += Row.Bot(it, 0) }
            tree[0].kids.forEach { walk(it, -1) }
        } else tree.forEach { walk(it, 0) }
        return out
    }
}
