package dev.taskdesk.mobile

import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow

/** Light, dark or the system's look (Settings › App › Appearance; this device). */
object AppTheme {
    const val SYSTEM = "system"
    const val LIGHT = "light"
    const val DARK = "dark"

    val mode = MutableStateFlow(SYSTEM)

    fun normalize(raw: String?): String = when (raw) {
        LIGHT, DARK -> raw
        else -> SYSTEM
    }

    fun isDark(pref: String, systemDark: Boolean): Boolean = when (pref) {
        LIGHT -> false
        DARK -> true
        else -> systemDark
    }

    private fun prefs(ctx: Context) = ctx.applicationContext.getSharedPreferences("behavior", 0)
    fun load(ctx: Context) { mode.value = normalize(prefs(ctx).getString("theme", null)) }
    fun set(ctx: Context, value: String) {
        val next = normalize(value)
        mode.value = next
        val edit = prefs(ctx).edit()
        if (next == SYSTEM) edit.remove("theme") else edit.putString("theme", next)
        edit.apply()
    }
}
