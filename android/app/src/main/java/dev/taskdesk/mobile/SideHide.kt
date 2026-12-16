package dev.taskdesk.mobile

import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive

/**
 * Navigation sections the person can hide on this device (Settings › App › Sidebar, matching web/sidehide.ts and
 * ios/Taskdesk/SideHide.swift). Inbox has its own switch under App › Advanced, so the phone apps configure Later, Scheduled, To-dos and Bots.
 */
enum class SideRow(val id: String, val label: String) {
    LATER("later", SettingsTree.App.LATER),
    SCHEDULED("scheduled", SettingsTree.App.SCHEDULED),
    TODOS("todos", SettingsTree.App.TODOS),
    BOTS("bots", SettingsTree.App.BOTS),
    ;

    companion object {
        /** The rows Settings › App › Sidebar lists: To-dos has its one switch on Settings › To-dos (web/sidehide.ts
         *  SIDEBAR_GROUP_ROWS); its saved hide stays the same. */
        val sidebarGroup: List<SideRow> get() = entries.filter { it != TODOS }
    }
}

/**
 * Device-local visibility of navigation sections (SharedPreferences JSON array, same format as web/sidehide.ts).
 * Pure helpers (`read`, `encode`, `set`, `isShown`) are unit-tested in SideHideTest.
 */
object SideHide {
    const val KEY = "side:hidden"

    val hidden = MutableStateFlow<Set<SideRow>>(emptySet())

    private fun prefs(ctx: Context) = ctx.getSharedPreferences("behavior", 0)

    fun load(ctx: Context) {
        hidden.value = read(prefs(ctx).getString(KEY, null))
    }

    fun setHidden(ctx: Context, row: SideRow, hide: Boolean) {
        val next = set(hidden.value, row, hide)
        hidden.value = next
        prefs(ctx).edit().putString(KEY, encode(next)).apply()
    }

    /** Known hidden rows from the stored JSON array; missing or broken input hides nothing. */
    fun read(raw: String?): Set<SideRow> {
        if (raw.isNullOrBlank()) return emptySet()
        val arr = runCatching { Json.parseToJsonElement(raw) as? JsonArray }.getOrNull() ?: return emptySet()
        val byId = SideRow.entries.associateBy { it.id }
        return arr.mapNotNull { el -> runCatching { el.jsonPrimitive.contentOrNull }.getOrNull()?.let(byId::get) }.toSet()
    }

    /** Encode hidden rows in canonical SideRow order as a JSON array string. */
    fun encode(set: Set<SideRow>): String =
        JsonArray(SideRow.entries.filter { it in set }.map { JsonPrimitive(it.id) }).toString()

    /** Hide (or show again) one section. */
    fun set(current: Set<SideRow>, row: SideRow, hide: Boolean): Set<SideRow> =
        if (hide) current + row else current - row

    fun isShown(current: Set<SideRow>, row: SideRow): Boolean = row !in current
}
