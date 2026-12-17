package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.Issue

/**
 * The To-dos tab's rules (web/issues.ts, the web's To-dos page web/Issues.tsx, ios/Taskdesk/Issues.swift): statuses,
 * the board's lanes, the list's order, the filters, the search and the simple checklist's sections. To-dos are things
 * people do: what agents do (each task's own issue) never shows (`forPeople`). Pure, tested in IssueRulesTest.
 */
object IssueRules {
    val STATUSES = listOf("backlog", "todo", "progress", "review", "done", "canceled")
    private val NAMES = mapOf("backlog" to "Backlog", "todo" to "To do", "progress" to "Doing", "review" to "To check", "done" to "Done", "canceled" to "Won't do")
    val PRIORITIES = listOf("No priority", "Urgent", "High", "Medium", "Low")
    /** The list's sections by status: active work first (web/issues.ts LIST_ORDER); Done and Canceled fold below. */
    val LIST_ORDER = listOf("progress", "review", "todo", "backlog", "done", "canceled")
    /** The board's Done lane shows the issues done in the last 14 days, unless "Show older". */
    const val RECENT_MS = 14 * 86_400_000.0

    /** A status's name in the app's language. */
    fun name(status: String) = NAMES[status]?.let { tr(it) } ?: status.replaceFirstChar { it.uppercase() }
    /** A priority's name in the app's language. */
    fun priorityName(p: Int) = tr(PRIORITIES.getOrElse(p) { PRIORITIES[0] })
    fun closed(i: Issue) = i.status == "done" || i.status == "canceled"

    /** The board's lanes; the phone shows one at a time (segments Todo · I do it · Done; `boardLanes`). No agents' lane. */
    enum class Lane(private val en: String) {
        BACKLOG("Todo"), PEOPLE("I do it"), DONE("Done"); // i18n-ignore (English keys; `label` translates)

        val label: String get() = tr(en)
    }

    /** web/issues.ts laneOf: Done (also canceled), Backlog (nobody does it yet), else the people's lane. */
    fun laneOf(status: String, assignee: String?): Lane = when {
        status == "done" || status == "canceled" -> Lane.DONE
        assignee.isNullOrEmpty() -> Lane.BACKLOG
        else -> Lane.PEOPLE
    }
    fun laneOf(i: Issue) = laneOf(i.status, i.assignee)

    /** web/issues.ts byPriority: urgent first by priority (none last), then the manual order (smaller first), newest first. */
    val byPriority: Comparator<Issue> = Comparator { a, b ->
        fun p(x: Issue) = if (x.priority == 0) 5 else x.priority
        p(a).compareTo(p(b)).takeIf { it != 0 } ?: a.order.compareTo(b.order).takeIf { it != 0 } ?: b.at.compareTo(a.at)
    }

    private val collator = java.text.Collator.getInstance(java.util.Locale.ROOT).apply { strength = java.text.Collator.PRIMARY }
    private fun isDigit(c: Char) = c in '0'..'9'

    /** A to Z like the web's localeCompare(…, { sensitivity: 'base', numeric: true }) and the iPhone's `.numeric`: case
     *  and accents do not matter, and a run of digits counts as its number ("Step 2" before "Step 10"). Java's Collator
     *  has no numeric mode, so the digit runs are compared here and the text between them by the Collator. */
    fun natural(a: String, b: String): Int {
        var i = 0
        var j = 0
        while (i < a.length && j < b.length) {
            val si = i
            val sj = j
            val c = if (isDigit(a[i]) && isDigit(b[j])) {
                while (i < a.length && isDigit(a[i])) i++
                while (j < b.length && isDigit(b[j])) j++
                val na = a.substring(si, i).trimStart('0')
                val nb = b.substring(sj, j).trimStart('0')
                if (na.length != nb.length) na.length.compareTo(nb.length) else na.compareTo(nb)
            } else {
                while (i < a.length && !isDigit(a[i])) i++
                while (j < b.length && !isDigit(b[j])) j++
                collator.compare(a.substring(si, i), b.substring(sj, j))
            }
            if (c != 0) return c
        }
        return (a.length - i).compareTo(b.length - j)
    }

    /** Last done first (web/issues.ts byDone). */
    val byDone: Comparator<Issue> = Comparator { a, b -> (b.doneAt ?: b.updatedAt).compareTo(a.doneAt ?: a.updatedAt) }

    /** The manual order of a board lane (smaller first), newest first. */
    private val manual: Comparator<Issue> = Comparator { a, b -> a.order.compareTo(b.order).takeIf { it != 0 } ?: b.at.compareTo(a.at) }

    /** How to-dos are ordered, like Linear's Display › Ordering (web/issues.ts ORDER_FIELDS, `orderSorter`); Priority by
     *  default. Each has fixed tie-breakers; the direction flips only the first key, no priority and no date stay last. */
    enum class OrderBy(private val en: String) {
        PRIORITY("Priority"), DUE("Due date"), UPDATED("Last updated"), CREATED("Last created"), STATUS("Status"), TITLE("Title"), MANUAL("Manual"); // i18n-ignore (English keys; `label` translates)

        val label: String get() = tr(en)
        /** Manual has no direction (Linear's rule). */
        val hasDirection: Boolean get() = this != MANUAL
    }

    /** web/issues.ts TIE_BREAKERS. */
    private val TIES = mapOf(
        OrderBy.PRIORITY to listOf(OrderBy.PRIORITY, OrderBy.DUE, OrderBy.UPDATED),
        OrderBy.DUE to listOf(OrderBy.DUE, OrderBy.PRIORITY, OrderBy.UPDATED),
        OrderBy.UPDATED to listOf(OrderBy.UPDATED, OrderBy.PRIORITY),
        OrderBy.CREATED to listOf(OrderBy.CREATED, OrderBy.PRIORITY),
        OrderBy.STATUS to listOf(OrderBy.STATUS, OrderBy.PRIORITY, OrderBy.DUE),
        OrderBy.TITLE to listOf(OrderBy.TITLE, OrderBy.PRIORITY),
        OrderBy.MANUAL to listOf(OrderBy.MANUAL),
    )
    private val STATUS_RANK = mapOf("progress" to 0, "review" to 1, "todo" to 2, "backlog" to 3, "done" to 4, "canceled" to 5)
    private fun missing(f: OrderBy, x: Issue) = when (f) { OrderBy.PRIORITY -> x.priority == 0; OrderBy.DUE -> x.due.isNullOrEmpty(); else -> false }
    /** A due date as it sorts: a day without a time is due at 9:00 (TodoRules.date), so it sorts there (#1440). */
    private fun dueKey(due: String) = if (due.isEmpty() || TodoRules.hasTime(due)) due else "${due}T09:00"
    /** One key in its natural order (urgent first, soonest first, newest first, A to Z, doing first, your order). */
    private fun field(f: OrderBy, a: Issue, b: Issue): Int = when (f) {
        OrderBy.PRIORITY -> a.priority.compareTo(b.priority)
        OrderBy.DUE -> dueKey(a.due ?: "").compareTo(dueKey(b.due ?: ""))
        OrderBy.UPDATED -> b.updatedAt.compareTo(a.updatedAt)
        OrderBy.CREATED -> b.at.compareTo(a.at)
        OrderBy.TITLE -> natural(a.text, b.text)
        OrderBy.STATUS -> (STATUS_RANK[a.status] ?: 9).compareTo(STATUS_RANK[b.status] ?: 9)
        OrderBy.MANUAL -> a.order.compareTo(b.order)
    }

    /** The compare of an ordering and its direction (web/issues.ts `orderSorter`): its tie-breakers, then the manual
     *  order, then newest. */
    fun sorter(o: OrderBy, desc: Boolean = false): Comparator<Issue> = Comparator { a, b ->
        for ((n, k) in TIES.getValue(o).withIndex()) {
            val ma = missing(k, a); val mb = missing(k, b)
            if (ma != mb) return@Comparator if (ma) 1 else -1
            if (ma) continue
            val c = field(k, a, b)
            if (c != 0) return@Comparator if (n == 0 && desc && o.hasDirection) -c else c
        }
        manual.compare(a, b)
    }

    /** Inside a group: open ones by `cmp`, done and "won't do" after them, last done first (web/issues.ts doneLast). */
    fun doneLast(cmp: Comparator<Issue>): Comparator<Issue> = Comparator { a, b ->
        val ca = closed(a); val cb = closed(b)
        when { ca != cb -> if (ca) 1 else -1; ca -> byDone.compare(a, b); else -> cmp.compare(a, b) }
    }

    /** One lane's issues: Done last done first, the others in the chosen ordering (Priority by default). */
    fun lane(issues: List<Issue>, lane: Lane, order: OrderBy = OrderBy.PRIORITY, desc: Boolean = false): List<Issue> {
        val items = issues.filter { laneOf(it) == lane }
        return if (lane == Lane.DONE) items.sortedWith(byDone) else items.sortedWith(sorter(order, desc))
    }

    /** Display › Grouping (web/issues.ts GROUPINGS): the list's sections and the board's columns, saved per layout. On
     *  the board "Who does it" is its classic lanes; the board has no "No grouping". */
    enum class GroupBy(private val en: String) {
        STATUS("Status"), WHO("Who does it"), PRIORITY("Priority"), LABEL("Label"), GROUP("Group"), NONE("No grouping"); // i18n-ignore (English keys; `label` translates)

        val label: String get() = tr(en)
        companion object {
            /** The groupings a layout offers. */
            fun forLayout(board: Boolean) = entries.filter { !board || it != NONE }
            /** The default of a layout: the list by status, the board by who does it (its lanes). */
            fun default(board: Boolean) = if (board) WHO else STATUS
        }
    }

    /** Groupings whose every column always shows on the board (web/issues.ts FIXED_KEYS). */
    val FIXED_KEYS = setOf(GroupBy.STATUS, GroupBy.PRIORITY)
    const val NO_LABEL = "\u0000none"
    /** What a grouping needs: who I am, the people and groups in their order, the known labels. */
    data class GroupCtx(val me: String, val people: List<String>, val groups: List<String>, val labels: List<String>)

    /** The keys an issue falls under (web/issues.ts groupKeys): a label grouping gives one per label, `NO_LABEL` without. */
    fun groupKeys(i: Issue, by: GroupBy): List<String> = when (by) {
        GroupBy.STATUS -> listOf(i.status)
        GroupBy.PRIORITY -> listOf(i.priority.toString())
        GroupBy.WHO -> listOf(i.assignee ?: "")
        GroupBy.GROUP -> listOf(i.group ?: "")
        GroupBy.LABEL -> if (i.labels.isEmpty()) listOf(NO_LABEL) else i.labels.map { it.lowercase() }.distinct()
        GroupBy.NONE -> listOf("all")
    }

    private fun keyOrder(by: GroupBy, ctx: GroupCtx, seen: List<String>): List<String> = when (by) {
        GroupBy.STATUS -> LIST_ORDER
        GroupBy.PRIORITY -> listOf("1", "2", "3", "4", "0")
        GroupBy.WHO -> (listOf("agent", ctx.me) + ctx.people + seen.filter { it.isNotEmpty() }).distinct() + ""
        GroupBy.GROUP -> (ctx.groups + seen.filter { it.isNotEmpty() }).distinct() + ""
        GroupBy.LABEL -> (ctx.labels.map { it.lowercase() } + seen.filter { it != NO_LABEL }).distinct()
            .sortedWith(Comparator<String>(::natural)) + NO_LABEL
        GroupBy.NONE -> listOf("all")
    }

    /** The groups in the grouping's order, each sorted by `cmp` (Done and Won't do under status: last done first).
     *  Empty groups only with `empty` (NONE: always its one group). */
    fun groupIssues(items: List<Issue>, by: GroupBy, ctx: GroupCtx, cmp: Comparator<Issue>, empty: Boolean = false): List<Pair<String, List<Issue>>> {
        val map = LinkedHashMap<String, MutableList<Issue>>()
        for (i in items) for (k in groupKeys(i, by)) map.getOrPut(k) { mutableListOf() }.add(i)
        return keyOrder(by, ctx, map.keys.toList()).map { k ->
            k to (map[k] ?: mutableListOf()).sortedWith(if (by == GroupBy.STATUS && (k == "done" || k == "canceled")) byDone else cmp)
        }.filter { it.second.isNotEmpty() || empty || by == GroupBy.NONE }
    }

    /** A group's name and the label it shows (the label keeps its own case). */
    fun groupName(by: GroupBy, key: String, list: dev.taskdesk.mobile.api.IssueList): String = when (by) {
        GroupBy.STATUS -> name(key)
        GroupBy.PRIORITY -> priorityName(key.toIntOrNull() ?: 0)
        GroupBy.WHO -> assigneeName(key.ifEmpty { null }, list.me, list.people)
        GroupBy.GROUP -> list.groups.firstOrNull { it.id == key }?.name ?: tr("No group")
        GroupBy.LABEL -> if (key == NO_LABEL) tr("No label") else list.labels.firstOrNull { it.name.lowercase() == key }?.name ?: list.issues.flatMap { it.labels }.firstOrNull { it.lowercase() == key } ?: key
        GroupBy.NONE -> tr("To-dos")
    }

    /** Open ones always; done and won't do for the person's window, 14 days by default (web/issues.ts recentEnough). */
    fun recentEnough(i: Issue, now: Double = System.currentTimeMillis().toDouble(), windowMs: Double = RECENT_MS) = !closed(i) || now - (i.doneAt ?: i.updatedAt) < windowMs

    /** The group chips under the filter (web/issues.ts mineGroupIds, web/issues.cases.json "mineGroups"): with several
     *  people Mine offers only the groups with a to-do of mine on screen (open, or done within the window; "none" for
     *  one without a group), so a group only someone else's to-dos use never shows; Everyone, or alone, every group (null). */
    fun mineGroupIds(items: List<Issue>, who: Who, me: String, team: Boolean, simple: Boolean, now: Double = System.currentTimeMillis().toDouble(), windowMs: Double): Set<String>? =
        if (!team || who != Who.MINE) null
        else items.filter { shownFor(it, who, me, team, simple) && recentEnough(it, now, windowMs) }.map { it.group?.takeIf { g -> g.isNotEmpty() } ?: "none" }.toSet()

    /** Done within the window (the Done lane without "Show older"). */
    fun recentDone(i: Issue, now: Double = System.currentTimeMillis().toDouble(), windowMs: Double = RECENT_MS) = now - (i.doneAt ?: i.updatedAt) < windowMs

    /** Settings › To-dos › Show done ones (web/issues.ts DONE_WINDOWS): how long done to-dos stay; `name` is the tr() key. */
    data class DoneWindow(val id: String, val ms: Double, val name: String)
    val DONE_WINDOWS = listOf(
        DoneWindow("1d", 86_400_000.0, "Last day"), // i18n-ignore: translated where shown
        DoneWindow("7d", 7 * 86_400_000.0, "Last 7 days"), // i18n-ignore: translated where shown
        DoneWindow("14d", RECENT_MS, "Last 14 days"), // i18n-ignore: translated where shown
        DoneWindow("all", Double.POSITIVE_INFINITY, "All"), // i18n-ignore: translated where shown
    )
    const val DEFAULT_DONE_WINDOW = "14d"
    /** The saved window; anything unknown is the default (web doneWindowOf). */
    fun doneWindowOf(v: String?): String = DONE_WINDOWS.firstOrNull { it.id == v }?.id ?: DEFAULT_DONE_WINDOW
    fun doneWindowMs(v: String?): Double = DONE_WINDOWS.first { it.id == doneWindowOf(v) }.ms

    /** Settings › To-dos › AI agents (web/issues.ts AGENT_TODO_MODES): what AI agents may do with your own to-dos. */
    data class AgentTodoMode(val id: String, val name: String, val tip: String)
    val AGENT_TODO_MODES = listOf(
        AgentTodoMode("auto", "Automatically", "AI agents add and edit to-dos you need to do on their own"), // i18n-ignore: translated where shown
        AgentTodoMode("ask", "Only when I ask", "AI agents add or edit your to-dos only when you tell them to or approve it"), // i18n-ignore: translated where shown
        AgentTodoMode("off", "Never", "AI agents can't add, edit or tick your to-dos"), // i18n-ignore: translated where shown
    )
    const val DEFAULT_AGENT_TODOS = "ask"
    fun agentTodosOf(v: String?): AgentTodoMode = AGENT_TODO_MODES.firstOrNull { it.id == v } ?: AGENT_TODO_MODES[1]

    /** Search (SearchMatch, docs/search.md): every term in the title, the key, the notes or a label, in any order. */
    fun matches(i: Issue, q: String): Boolean = SearchMatch.matches(listOf(i.text, i.key, i.notes) + i.labels, q)

    /** Whether a to-do shows on the To-dos tab at all: never the issues agents do (web/issues.ts forPeople). */
    fun forPeople(i: Issue) = i.assignee != "agent"

    /** The filter, the same words as the task lists (web/issues.ts WHO): Mine (the default: what I do myself) or
     *  Everyone (the whole team's list with what nobody does yet). Shown only with several people (`whoShown`). */
    enum class Who(private val en: String) {
        MINE("Mine"), ALL("Everyone"); // i18n-ignore (English keys; `label` translates)

        val label: String get() = tr(en)
        companion object {
            /** A saved filter read back; anything else is Mine (also the old Agents filter; web/issues.ts cleanWho). */
            fun of(saved: String?): Who = if (saved == ALL.name) ALL else MINE
        }
    }

    /** Mine · Everyone shows only when more than one person is on this server (web/issues.ts whoShown). */
    fun whoShown(people: Int) = people > 1

    /** The lanes the board shows (web/issues.ts boardLaneIds, web/issues.cases.json "lanes"): with several people Mine
     *  has no Todo lane, since what nobody does yet is never mine; alone, every lane. */
    fun boardLanes(who: Who, team: Boolean): List<Lane> = if (team && who == Who.MINE) listOf(Lane.PEOPLE, Lane.DONE) else Lane.entries

    /** The people's lane's name (web/issues.ts peopleLaneName): "We do it" with several people under Everyone (it holds
     *  the whole team's), else "I do it". English; translated where shown. */
    fun peopleLaneName(who: Who, team: Boolean): String = if (team && who != Who.MINE) "We do it" else "I do it" // i18n-ignore

    /** A lane's name as shown under the filter. */
    fun laneName(l: Lane, who: Who, team: Boolean): String = if (l == Lane.PEOPLE) tr(peopleLaneName(who, team)) else l.label

    /** Whether a to-do shows under the filter (web/issues.ts shownFor): never what agents do; alone (`team` false)
     *  everything; Everyone everything; Mine what I do, and in the simple list also what nobody does yet. */
    fun shownFor(i: Issue, who: Who, me: String, team: Boolean, simple: Boolean): Boolean {
        if (!forPeople(i)) return false
        if (!team || who == Who.ALL) return true
        return i.assignee == me || (simple && i.assignee.isNullOrEmpty())
    }

    /** web/issues.ts dropInto / dropFields and web/Issues.tsx dropInCol. */
    fun moveFields(i: Issue, by: GroupBy, from: String, to: String, name: String, me: String,
                   rows: List<Issue>, before: String?, order: OrderBy): Map<String, Any?> = buildMap {
        if (from != to) when (by) {
            GroupBy.STATUS -> put("status", to)
            GroupBy.PRIORITY -> put("priority", to.toInt())
            GroupBy.GROUP -> put("group", to.ifEmpty { null })
            GroupBy.LABEL -> put("labels", if (to == NO_LABEL) emptyList() else i.labels.filterNot {
                it.equals(from, true) || it.equals(to, true)
            } + name)
            GroupBy.WHO -> when (Lane.valueOf(to)) {
                Lane.DONE -> put("status", "done")
                Lane.BACKLOG -> { put("status", "backlog"); put("assignee", null) }
                Lane.PEOPLE -> {
                    put("status", if (closed(i) || i.status == "backlog") "todo" else i.status)
                    put("assignee", i.assignee?.takeUnless { it.isEmpty() || it == "agent" } ?: me)
                }
            }
            GroupBy.NONE -> Unit
        }
        if (from == to && by == GroupBy.WHO && to == "DONE") return@buildMap
        if (order != OrderBy.MANUAL && (by != GroupBy.WHO || from == to)) return@buildMap
        val others = rows.filterNot { it.id == i.id }
        val at = others.indexOfFirst { it.id == before }.takeIf { it >= 0 } ?: others.size
        val prev = others.getOrNull(at - 1)?.order
        val next = others.getOrNull(at)?.order
        put("order", when {
            prev == null -> next?.minus(1) ?: i.order
            next == null -> prev + 1
            else -> (prev + next) / 2
        })
    }

    /** Only undo fields that changed. Clearing a due date also removes its reminders. */
    fun previousFields(i: Issue, keys: Set<String>): Map<String, Any?> = mapOf(
        "title" to i.text, "notes" to i.notes.orEmpty(), "priority" to i.priority, "labels" to i.labels,
        "group" to i.group, "assignee" to i.assignee, "status" to i.status, "order" to i.order,
        "due" to i.due, "remind" to i.remind.orEmpty(),
    ).filterKeys { it in keys || (it == "remind" && "due" in keys) }

    /** What shows: the who filter, the group chip (null: all) and the search. */
    fun filter(issues: List<Issue>, who: Who, group: String?, query: String, me: String, team: Boolean = true, simple: Boolean = false): List<Issue> = issues.filter { i ->
        (group == null || (i.group?.ifEmpty { null } ?: "none") == group) && shownFor(i, who, me, team, simple) && matches(i, query)
    }

    /** The To-dos tab's style (the person's `todoStyle`, web/issues.ts todoStyleOf): simple unless "advanced". */
    fun simpleStyle(v: String?) = v != "advanced"

    /** The simple list's order inside a section (web/todos.ts byDue): earliest due first, then the ones without a
     *  date, newest first. */
    val byDue: Comparator<Issue> = Comparator { a, b ->
        val da = a.due?.let { TodoRules.date(it) }
        val db = b.due?.let { TodoRules.date(it) }
        when {
            da != null && db != null -> da.compareTo(db).takeIf { it != 0 } ?: b.at.compareTo(a.at)
            da != null -> -1
            db != null -> 1
            else -> b.at.compareTo(a.at)
        }
    }

    /** The simple list's sections (web/issues.ts dueSections): open to-dos by due date (Overdue, Today, Next 7 days,
     *  Later, No date), soonest first inside, only the sections with something in them. */
    fun dueSections(items: List<Issue>, now: java.time.LocalDateTime = java.time.LocalDateTime.now()): List<Pair<String, List<Issue>>> {
        val open = items.filter { !closed(it) }
        return TodoRules.BUCKETS.map { b -> b to open.filter { TodoRules.bucket(it.due, now) == b }.sortedWith(byDue) }.filter { it.second.isNotEmpty() }
    }

    /** The simple list names who does a to-do only when one on screen is someone else's (web/issues.ts othersShown). */
    fun othersShown(items: List<Issue>, me: String) = items.any { !it.assignee.isNullOrEmpty() && it.assignee != me }

    /** "You", a teammate's name or "Nobody yet". */
    fun assigneeName(a: String?, me: String, people: List<dev.taskdesk.mobile.api.IssuePerson>): String = when {
        a.isNullOrEmpty() -> tr("Nobody yet")
        a == me -> tr("You")
        else -> people.firstOrNull { it.id == a }?.name ?: a
    }

    /** A new issue (the + button), like the web's quick add: without group and labels it goes with `tidy`, so a small
     *  model names, files and labels it. From the I do it lane, Mine or the simple list it is mine (Todo), else the
     *  backlog. */
    fun newIssueBody(title: String, notes: String, status: String, priority: Int, assignee: String?, group: String?, labels: List<String>, due: String? = null, remind: List<Int> = emptyList()): Map<String, Any?> = buildMap {
        put("title", title.trim())
        if (notes.isNotBlank()) put("notes", notes.trim())
        put("status", status)
        put("priority", priority)
        // To-dos are things people do: never "agent".
        put("assignee", assignee?.takeIf { it != "agent" })
        if (group != null) put("group", group)
        if (labels.isNotEmpty()) put("labels", labels)
        // A due date and its reminder steps (server/todos.ts sends them), as the iPhone's to-do editor.
        if (due != null) { put("due", due); if (remind.isNotEmpty()) put("remind", remind) }
        if (group == null && labels.isEmpty()) put("tidy", true)
    }
}
