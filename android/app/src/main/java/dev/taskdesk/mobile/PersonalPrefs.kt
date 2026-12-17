package dev.taskdesk.mobile

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull

/**
 * The person's own settings the phone applies itself (GET /api/settings/personal, the same switches as the web's
 * Settings › Tasks and replies and Optional features): Sort by urgency, Show Bots, Only my tasks and the Developer
 * module. The server keeps them for every device; the rest of that answer (sameTask, quietFyi, defaultFolder, …) acts
 * on the server only. Pure, tested in PersonalPrefsTest. The web is the reference (web/App.tsx, web/features.ts).
 */
data class PersonalPrefs(
    /** Sort by urgency: Needs you in the order of the server's `rank` (server/rank.ts). */
    val smartOrder: Boolean = false,
    /** Show Bots (on by default): off, no Bots section and idle Bots list like other tasks (web view.ts botAway). */
    val bots: Boolean = true,
    /** Only my tasks (a shared server): the list stays on Mine and the Mine / Everyone switch is hidden. */
    val onlyMine: Boolean = false,
    /** The person's own module switches (web/features.ts); null: a server that does not say them (as before: all shown). */
    val features: Map<String, Boolean>? = null,
    /** A task of the person ran in a git folder: Developer is on by itself. */
    val gitSeen: Boolean = false,
    /** Settings › To-dos (web/issues.ts todoStyleOf): "simple" (the default, a plain checklist by due date) or
     *  "advanced" (board, status, priority, tags). Null: a server that does not say it (the row stays hidden). */
    val todoStyle: String? = null,
    /** Settings › To-dos › Show done ones (web/issues.ts doneWindowOf): "1d", "7d", "14d" (the default) or "all". */
    val doneWindow: String? = null,
    /** Settings › To-dos › AI agents (web/issues.ts agentTodosOf): "auto", "ask" (the default) or "off". */
    val agentTodos: String? = null,
    val fullContext: Boolean = false,
    val inboxUsed: Boolean = false,
    /** Settings › AI providers › Automatic choice prefers: "economy", "balanced" (default) or "quality". */
    val routeMode: String? = null,
) {
    /** The To-dos tab shows the simple checklist (also before the settings are read, and on an older server). */
    val inboxOn: Boolean get() = features?.get("inbox") ?: inboxUsed

    val todoSimple: Boolean get() = IssueRules.simpleStyle(todoStyle)

    /** How long done to-dos stay in the To-dos tab. */
    val doneWindowMs: Double get() = IssueRules.doneWindowMs(doneWindow)

    /** Developer (web/features.ts `featureOn`): the person's switch, else on once a task ran in a git folder. Folders,
     *  places and the model on New task, Compact and Runs on in a chat, Compact long chats at in Settings. */
    val developer: Boolean get() = features?.let { it["developer"] ?: gitSeen } ?: true

    /** The list's filter: Mine while Only my tasks is on, else the person's pick (web App.tsx `who`). */
    fun who(pick: Who): Who = if (onlyMine) Who.MINE else pick

    /** The Mine / Everyone switch shows: a shared server and Only my tasks off. */
    fun whoShown(shared: Boolean): Boolean = shared && !onlyMine

    /** Bots for the person now: the server's flag (`caps.bots`, null from an older server: on) and their own switch. */
    fun botsOn(capsBots: Boolean?): Boolean = bots && capsBots != false

    companion object {
        /** From the server's answer; a key it leaves out keeps its default. */
        fun of(o: JsonObject): PersonalPrefs {
            fun b(k: String) = (o[k] as? JsonPrimitive)?.booleanOrNull
            val feats = (o["features"] as? JsonObject)?.let { f -> f.mapNotNull { (k, v) -> (v as? JsonPrimitive)?.booleanOrNull?.let { k to it } }.toMap() }
            return PersonalPrefs(
                smartOrder = b("smartOrder") ?: false,
                bots = b("bots") ?: true,
                onlyMine = b("onlyMine") ?: false,
                fullContext = b("fullContext") ?: false,
                features = feats ?: if (o.containsKey("gitSeen")) emptyMap() else null,
                gitSeen = b("gitSeen") ?: false,
                inboxUsed = b("inboxUsed") ?: false,
                todoStyle = (o["todoStyle"] as? JsonPrimitive)?.contentOrNull,
                doneWindow = (o["doneWindow"] as? JsonPrimitive)?.contentOrNull,
                agentTodos = (o["agentTodos"] as? JsonPrimitive)?.contentOrNull,
                routeMode = (o["routeMode"] as? JsonPrimitive)?.contentOrNull,
            )
        }

        /**
         * Sort by urgency (web/priority.ts `rankFirst`): tasks with a rank first, by rank; the others keep their order
         * (a stable sort). Applied to Needs you only, before the priority tasks are pinned on top.
         */
        fun <T> rankFirst(list: List<T>, rank: (T) -> Int?): List<T> = list.sortedBy { rank(it) ?: Int.MAX_VALUE }
    }
}
