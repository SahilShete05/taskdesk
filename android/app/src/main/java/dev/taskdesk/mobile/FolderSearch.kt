package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.Folder

/**
 * The rows of the folder search (Settings › Default folder), like the web's FolderPicker (web/NewSession.tsx): a typed
 * path (starts with ~ or /) first, then the folders whose path has the search text, recent ones before the repositories.
 */
object FolderSearch {
    data class Row(val path: String, val recent: Boolean, val typed: Boolean)

    fun rows(folders: List<Folder>, q: String): List<Row> {
        val t = q.trim()
        val match = SearchMatch.filter(folders, q) { listOf(it.path) }.map { Row(it.path, it.recent, false) }
        val typed = if ((t.startsWith("~") || t.startsWith("/")) && folders.none { it.path == t }) listOf(Row(t, false, true)) else emptyList()
        return typed + match.filter { it.recent } + match.filter { !it.recent }
    }
}
