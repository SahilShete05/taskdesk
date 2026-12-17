package dev.taskdesk.mobile

/**
 * "Share to…": what another app shared goes into a new task or into any session the person may write into. The picker
 * is the task list itself (ui/TaskListScreen.kt with a `pick`: its views, the Bots, Mine or Everyone), New task on top;
 * this is its search, web/sharetargets.ts written again: every word of the query in the title or the folder, any case,
 * in the list's own order. Every case of web/sharetargets.cases.json runs in ShareTargetsTest (and on the web and the
 * iPhone, `ShareTargets` in SharePicker.swift): change them together.
 */
object ShareTargets {
    data class Item(val id: String, val title: String, val cwd: String? = null)

    fun ids(tasks: List<Item>, query: String = ""): List<String> {
        val want = words(query)
        return tasks.filter { matches(it.title, it.cwd, want) }.map { it.id }
    }

    fun words(query: String): List<String> = SearchMatch.terms(query)

    fun matches(title: String, cwd: String?, want: List<String>): Boolean {
        val folder = cwd.orEmpty().split('/').lastOrNull { it.isNotEmpty() }.orEmpty()
        return SearchMatch.matchesTerms(listOf(title, folder), want)
    }
}
