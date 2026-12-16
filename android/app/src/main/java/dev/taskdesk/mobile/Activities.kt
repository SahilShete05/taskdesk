package dev.taskdesk.mobile

import dev.taskdesk.mobile.api.ChatEvent
import dev.taskdesk.mobile.api.NotePart

/** What happened to a task, as one quiet line in the chat (server/activity.ts: a split, a merge, a switch, a reminder,
 *  …). The server sets `labelKey` + `labelVars` (+ `labelSubs`), `whoKey` + `whoVars` and `icon`
 *  (web/activityitem.ts); the app only translates (ui/ActivityRow.kt draws). A text without a key shows as it came. All
 *  three apps run shared/items/activityitem.cases.json. */
object Activities {
    /** The line in the app's language: the key with its vars (each sub translated first), else the text as it came. */
    fun text(e: ChatEvent, t: ToolTr = ToolGroups.appTr): String {
        val key = e.labelKey ?: return e.text.orEmpty()
        return Notes.part(NotePart(key, e.labelVars, e.labelSubs), t)
    }

    /** "by Alice" in the app's language. */
    fun who(e: ChatEvent, t: ToolTr = ToolGroups.appTr): String? {
        val key = e.whoKey ?: return e.who
        return t(key, e.whoVars.orEmpty())
    }

    /** The icon of each act (web/activityitem.ts ACT_ICONS), for an older server that sends no `icon`. */
    val actIcons = mapOf(
        "page" to "globe", "widget" to "visual", "split" to "split", "kept" to "kept", "merge" to "merge", "closed" to "closed",
        "account" to "account", "provider" to "model", "place" to "server", "schedule" to "repeat", "unschedule" to "repeat",
        "remind" to "bell", "reminded" to "bell", "unremind" to "bellOff", "archive" to "archive", "unarchive" to "unarchive",
        "reply" to "message", "stop" to "stop", "resume" to "play", "rename" to "pencil", "access" to "lock", "report" to "bug",
        "clipboard" to "copy", "priority" to "priority", "import" to "import", "overlap" to "merge",
    )

    /** The icon's name: the server's, else by the act. */
    fun icon(e: ChatEvent): String = e.icon ?: actIcons[e.act.orEmpty()] ?: "clock"
}
