package dev.taskdesk.mobile

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import android.net.Uri
import dev.taskdesk.mobile.api.AccountUsage
import dev.taskdesk.mobile.api.Api
import dev.taskdesk.mobile.api.ApiException
import dev.taskdesk.mobile.api.loginsBroken
import dev.taskdesk.mobile.api.people as listPeople
import dev.taskdesk.mobile.api.BotStats
import dev.taskdesk.mobile.api.BugReportsPage
import dev.taskdesk.mobile.api.ChatEvent
import dev.taskdesk.mobile.api.Folder
import dev.taskdesk.mobile.api.Issue
import dev.taskdesk.mobile.api.IssueLabel
import dev.taskdesk.mobile.api.IssueList
import dev.taskdesk.mobile.api.Me
import dev.taskdesk.mobile.api.Model
import dev.taskdesk.mobile.api.Place
import dev.taskdesk.mobile.api.ProviderUsage
import dev.taskdesk.mobile.api.TaskItem
import dev.taskdesk.mobile.api.TodosPage
import dev.taskdesk.mobile.push.Push
import dev.taskdesk.mobile.vault.Passwords
import java.util.TimeZone
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.withLock
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody

/**
 * The app's state, like ios/Taskdesk/Store.swift: the pairing, the task list and the open task's chat, read every 4 s
 * while the app is in front (the phone listener has no live channel).
 */
class Store(app: Application) : AndroidViewModel(app) {
    private val ctx get() = getApplication<Application>()

    /** The current server (SavedServers), the demo, or null: not connected (the pairing screen). */
    val pairing = MutableStateFlow(Pairing.load(app))
    /** The servers this phone is connected to, in the order they were added (Settings › Environments, the list's switcher). */
    val servers = MutableStateFlow(SavedServers.list(app))
    /** The current entry's id (SavedServers.DEMO in the demo, null when not connected). */
    val currentServer = MutableStateFlow(SavedServers.current(app))
    /** "Add server": the pairing screen over the app, until a pairing worked or the person went back. */
    val addingServer = MutableStateFlow(false)
    /** Protected: requests, accesses, the computer guard and website logins (phase 4). */
    val vault = dev.taskdesk.mobile.vault.VaultModel(app, viewModelScope, pairing)
    private val cache = ChatCache(app)
    private val prefs = app.getSharedPreferences("behavior", 0)
    val tasks = MutableStateFlow(if (Pairing.load(app) != null) cache.tasks() else emptyList())
    /** The ETag of the list read this run (server/tasklist.ts): the 4-second poll sends it and mostly gets a 304. */
    private var listEtag: String? = null
    /** The archive comes in pages as the person scrolls (GET /api/tasks/archive); the list leaves it out. */
    val archiveMore = MutableStateFlow(true)
    private var archiveCursor: String? = null
    private var archiveStarted = false
    private var archiveLoading = false
    val loaded = MutableStateFlow(false)
    val error = MutableStateFlow<String?>(null)
    val openTask = MutableStateFlow<String?>(null)
    val events = MutableStateFlow<List<ChatEvent>>(emptyList())
    /** The open chat has been read from the server at least once (#1417). */
    val chatLoaded = MutableStateFlow(false)
    /** The open chat's first load failed with nothing cached: shown in place of placeholders with Try again (#1417). */
    val chatLoadError = MutableStateFlow<String?>(null)
    private var chatLoggedError: String? = null
    private var chatLoadGen = 0
    val sending = MutableStateFlow(false)
    /** The note after a decision (the iPhone's toast): what happened, Undo where the action has one, Next task. */
    val toast = MutableStateFlow<Toast?>(null)
    val folders = MutableStateFlow<List<Folder>>(emptyList())
    val places = MutableStateFlow<List<Place>>(emptyList())
    /** The Taskdesk did not answer the last read: the app shows what it has and sends nothing (view only, like the iPhone). */
    val offline = MutableStateFlow(false)
    val tab = MutableStateFlow(Tab.TASKS)
    val me = MutableStateFlow<Me?>(null)
    /** `me` as last saved with the list (ChatCache): the list filters Mine with it until GET /api/me answers. */
    val savedMe = MutableStateFlow(if (Pairing.load(app) != null) cache.me() else null)
    /** The server has a browser with a profile of mine (GET /api/browser): the Chats screen's and the chat's globe show. */
    val hasBrowser = MutableStateFlow(false)
    private var browserChecked = false
    val models = MutableStateFlow<List<Model>>(emptyList())
    val todos = MutableStateFlow(TodosPage())
    /** The issue tracker (GET /api/issues); null: this Taskdesk has none for the phone (404/403), so no Issues tab. */
    val issues = MutableStateFlow<IssueList?>(null)
    private var issuesChecked = false
    /** The To-dos tab's choices, kept on this phone: Mine · Everyone (an old saved Agents reads as Mine), Ordering and
     *  Grouping for each layout. */
    val issueView = MutableStateFlow(IssueView(
        board = prefs.getBoolean("issueBoard", false),
        hidden = prefs.getStringSet("issueHidden", emptySet()).orEmpty(),
        who = IssueRules.Who.of(prefs.getString("issueWho", null)),
        order = runCatching { IssueRules.OrderBy.valueOf(prefs.getString("issueOrder", null) ?: "") }.getOrDefault(IssueRules.OrderBy.PRIORITY),
        desc = prefs.getBoolean("issueDesc", false),
        listGrouping = runCatching { IssueRules.GroupBy.valueOf(prefs.getString("issueGrouping", null) ?: "") }.getOrDefault(IssueRules.GroupBy.STATUS),
        boardGrouping = runCatching { IssueRules.GroupBy.valueOf(prefs.getString("issueBoardGrouping", null) ?: "") }.getOrDefault(IssueRules.GroupBy.WHO),
    ))
    val bots = MutableStateFlow<List<BotStats>>(emptyList())
    val accounts = MutableStateFlow<List<AccountUsage>>(emptyList())
    /** Shared server: the people (GET /api/people), for owner names on rows and in quotes. Empty on a single computer. */
    val people = MutableStateFlow<Map<String, dev.taskdesk.mobile.api.PersonItem>>(emptyMap())
    /** Shared server: how many connector logins or keys are broken (the Settings tab's "!", Access › Connectors). */
    val brokenLogins = MutableStateFlow(0)
    /** A connector's sign-in page sent the browser back (taskdesk://logins): the Connectors page shows how it went. */
    val loginReturn = MutableStateFlow<LoginReturn?>(null)
    val providers = MutableStateFlow<List<ProviderUsage>>(emptyList())
    /** The one account new tasks take (GET /api/providers `inUse`, InUseState). */
    val inUse = MutableStateFlow(InUseState.UNKNOWN)
    /** The model picker's favourites (GET /api/settings/favorites, the same list on every device). */
    val favorites = MutableStateFlow<List<ModelRows.Pick>>(emptyList())
    /** What New task opens with: a share sent to New task ("Share to…"), or a new task that did not start. */
    val shared = MutableStateFlow<Shared?>(null)
    /** What another app shared to Taskdesk (the share sheet), while "Share to…" (ui/SharePickerScreen.kt) asks where it goes. */
    val sharePick = MutableStateFlow<Shared?>(null)
    /** A share sent into one of my tasks: that task's chat puts it into its reply box (ChatScreen `sharedIn`). */
    val sharedInto = MutableStateFlow<Pair<String, Shared>?>(null)
    /** Settings › Sessions: open the next task in Needs you after Archive or a reminder (this device, off by default). */
    val autoNext = MutableStateFlow(prefs.getBoolean("autoNext", false))
    /** Settings › Bug reports: the sent reports and whether Taskdesk offers reports on errors. */
    val bugReports = MutableStateFlow<BugReportsPage?>(null)
    /** "Report a bug" was asked for: the activity takes the screenshot, then opens the sheet (`openBugReport`). */
    val bugAsk = MutableStateFlow<BugAsk?>(null)
    /** The open bug report sheet. */
    val bugSheet = MutableStateFlow<BugSheet?>(null)
    /** The uploaded screenshot of the open sheet (uploaded once, for the preview and Send). */
    private var shotPath: String? = null
    private var botsAt = 0L
    /** The person's projects (GET /api/projects, Projects.kt); null: none known (an older server answers 404). */
    val projects = MutableStateFlow<ProjectsInfo?>(null)
    /** Folded project headings of the task list, on this device (the web's `folded-projects`). */
    val foldedProjects = MutableStateFlow(prefs.getStringSet("foldedProjects", null)?.toSet() ?: emptySet())
    private var projectsAt = 0L
    fun toggleProject(id: String) {
        val next = if (id in foldedProjects.value) foldedProjects.value - id else foldedProjects.value + id
        foldedProjects.value = next
        prefs.edit().putStringSet("foldedProjects", next).apply()
    }
    private val _segment = MutableStateFlow(Segment.ACTIVE)
    val segment: StateFlow<Segment> = _segment

    private var poller: Job? = null
    /** Decision stacks closed on this phone while `stack-close` is in flight: keyed by (taskId, stackId) to reason. */
    private var closedStacks = mapOf<Pair<String, String>, String>()
    private fun closedFor(taskId: String): Map<String, String> =
        closedStacks.entries.filter { it.key.first == taskId }.associate { it.key.second to it.value }

    /** The in-app banner of a priority task that just entered Needs you while its chat is not open (Priority.headsUp). */
    val headsUp = MutableStateFlow<TaskItem?>(null)
    /** The waiting priority tasks at the last read (null before the first one) and the stays put off with Later. */
    private var headsUpKeys: Set<String>? = null
    private val headsUpLater = mutableSetOf<String>()

    fun setSegment(s: Segment) { _segment.value = s }

    /** Shared server: the list shows Mine or Everyone (web/team.ts `filterTasks`). Every app start opens on Mine. */
    val who = MutableStateFlow(Who.MINE)
    fun setWho(w: Who) { who.value = w }
    /** The filter menu's Sort into: one list or by projects, the person's own setting on the server (the computer's
     *  sidebar sorts the same way). Shown at once; back as it was when the server refuses. */
    fun setListSort(sort: String) {
        val p = pairing.value ?: return
        val was = projects.value ?: return
        if (was.sort == sort) return
        projects.value = was.copy(sort = sort)
        viewModelScope.launch {
            runCatching { Api(p).setListSort(sort) }
                .onSuccess { saved -> if (saved != null) projects.value = saved }
                .onFailure { projects.value = was; toast.value = Toast(tr("Could not change how the list sorts.")) }
        }
    }
    /** The person's own settings the phone applies (PersonalPrefs.kt): read with /api/me, once a minute and whenever
     *  Settings reads or saves them, so a switch there changes the list at once. */
    val personal = MutableStateFlow(PersonalPrefs())
    /** The answer of GET/POST /api/settings/personal; a change of Show Bots reads the Bots and /api/me (caps.bots) again. */
    fun applyPersonal(o: kotlinx.serialization.json.JsonObject) {
        val next = PersonalPrefs.of(o)
        val botsChanged = next.bots != personal.value.bots
        personal.value = next
        if (botsChanged) { loadMe(); loadBots() }
    }
    /** Simple checklist or advanced to-dos (`todoStyle`, web Settings › To-dos): shown at once, then saved. */
    fun setTodoStyle(v: String) {
        val p = pairing.value ?: return
        personal.value = personal.value.copy(todoStyle = v)
        if (p.isDemo) return
        viewModelScope.launch {
            runCatching { Api(p).savePersonal("todoStyle", v) }.onSuccess(::applyPersonal).onFailure { ErrorLog.add("Saving the to-do style failed", it); readPersonal(Api(p), p) }
        }
    }
    fun applyPersonalText(text: String) {
        runCatching { dev.taskdesk.mobile.api.json.parseToJsonElement(text) as? kotlinx.serialization.json.JsonObject }.getOrNull()?.let(::applyPersonal)
    }
    private suspend fun readPersonal(api: Api, p: Pairing) {
        runCatching { api.personal() }.onSuccess { if (pairing.value == p) applyPersonal(it) }
    }
    /** The list's filter now: Mine while Only my tasks is on (web App.tsx `who`). */
    val whoNow: Who get() = personal.value.who(who.value)
    /** Who the phone acts as, for the team rules (single-user until /api/me answers). */
    val viewer: Viewer get() = Viewer.of(me.value)

    enum class Tab { TASKS, BOTS, TODOS, ISSUES, INBOX, SETTINGS }
    val inboxChannels = MutableStateFlow(false)
    fun openInboxChannels() {
        if (!personal.value.inboxOn) return
        inboxChannels.value = true
        setTab(Tab.INBOX)
    }
    data class LoginReturn(val name: String, val ok: Boolean, val error: String?, val at: Long = System.currentTimeMillis())
    /** Display (web/issues.ts): Mine · Everyone, Ordering with its direction and the Grouping of the list's sections. */
    data class IssueView(
        val who: IssueRules.Who, val order: IssueRules.OrderBy = IssueRules.OrderBy.PRIORITY,
        val desc: Boolean = false,
        val listGrouping: IssueRules.GroupBy = IssueRules.GroupBy.STATUS,
        val boardGrouping: IssueRules.GroupBy = IssueRules.GroupBy.WHO,
        val board: Boolean = false,
        val hidden: Set<String> = emptySet(),
    ) {
        val groupBy get() = if (board) boardGrouping else listGrouping
    }
    /** `why` and `projectId`: a new task that did not start (`waitingDrafts`), with its error and project. */
    data class Shared(val text: String, val uris: List<Uri>, val why: String? = null, val projectId: String? = null)
    /** `task`: the report is about it; `offer`: an offered report (an offer card's "See it first"). */
    data class BugAsk(val task: String?, val offer: String?, val at: Long = System.currentTimeMillis())
    /** `shot`: the JPEG taken before the sheet opened; `summary`: the offered report's error. */
    class BugSheet(val task: String?, val offer: String?, val shot: ByteArray?, val summary: String? = null)

    fun setTab(t: Tab) {
        tab.value = t
        when (t) {
            Tab.TODOS -> loadTodos()
            Tab.ISSUES -> loadIssues()
            Tab.SETTINGS -> { loadMe(); loadUsage(); loadBugReports(); loadTeam() }
            Tab.BOTS -> loadBots()
            Tab.INBOX, Tab.TASKS -> Unit
        }
    }

    private fun resetHeadsUp() { headsUp.value = null; headsUpKeys = null; headsUpLater.clear() }

    // Keep an unhandled tap across a turn, including while the person decides whether to leave an editor.
    class NotificationTap(
        val sid: String?, val task: String?, val page: String? = null, val grant: String? = null,
        val action: String? = null, val ask: String? = null, val answer: String? = null, val reply: String? = null,
    )
    val notificationTap = MutableStateFlow<NotificationTap?>(null)

    /** A tap can wait for confirmation. Recheck the server before leaving the editor or sending a reply. */
    fun openNotification(tap: NotificationTap): Boolean {
        if (!notificationTap.compareAndSet(tap, null)) return false
        val sid = tap.sid
        if (sid != null && (servers.value.none { it.id == sid } || !switchServer(sid))) return false
        if (pairing.value == null) return false
        when (tap.page) {
            "vault", "mac" -> {
                vault.refresh()
                tap.grant?.let { vault.showGrant(it) }
            }
            "todos" -> openTodos()
            else -> {
                val id = tap.task ?: return false
                tap.action?.let { notificationAction(it, id, tap.ask, tap.answer, tap.reply, sid) }
                setTab(Tab.TASKS)
                if (openTask.value == id) reloadChat() else open(id)
            }
        }
        shared.value = null
        sharePick.value = null
        if (bugSheet.value != null) closeBugReport()
        addingServer.value = false
        return true
    }

    /** A to-do reminder's notification: the to-do list (the Issues tab when the server has issues). */
    fun openTodos() {
        open(null)
        setTab(if (issues.value != null) Tab.ISSUES else Tab.TODOS)
    }

    fun setAutoNext(on: Boolean) { autoNext.value = on; prefs.edit().putBoolean("autoNext", on).apply() }

    /** An invite link is being used (the node joins the Taskdesk network); its error when it failed. */
    val joining = MutableStateFlow(false)
    val joinError = MutableStateFlow<String?>(null)

    /** A pairing link or a Taskdesk network invite link (the camera app, or pasted): true when it was one. A new server
     *  is added to the saved ones and becomes the current one; the others stay. `done`: an invite link's result once it
     *  is known (true: paired), for the server setup's Connect (setup/). */
    fun pair(link: String, done: ((Boolean) -> Unit)? = null): Boolean {
        Pairing.parseJoin(link)?.let { join(it, done); return true }
        val p = Pairing.parse(link) ?: return false
        paired(p)
        done?.invoke(true)
        return true
    }

    /**
     * An invite link: a fresh node joins the server's network with the one-time key (its old keys for that server go
     * first), and only when it is up and the phone listener answers does the pairing count. A computer's code
     * (`Join.needsToken`, docs/phone-setup.md) joins the web UI (port 80) first, asks there for this phone's own token
     * (`POST /api/mobile/token`) and then talks to the phone listener the answer names. The node keeps its keys for
     * the new target: its state folder is per control host (MeshNode.stateDir), so the one-time key is not needed again.
     */
    private var failedKey: String? = null

    private fun join(j: Join, done: ((Boolean) -> Unit)? = null) {
        // The camera keeps seeing the code: a code that failed is not tried again by itself.
        if (joining.value || j.key == failedKey) { done?.invoke(false); return }
        joining.value = true; joinError.value = null
        val link = j.pairing.mesh!!
        // The current server's polls would start its own node again in the middle of the join (one node at a time).
        val polling = poller?.isActive == true
        stop()
        viewModelScope.launch {
            try {
                MeshNode.forget(link)
                val node = MeshNode.ensure(link, j.key)
                val final = if (j.needsToken) phoneToken(link, node) else j.pairing
                Api(final).me()
                paired(final)
                done?.invoke(true)
            } catch (e: Exception) {
                failedKey = j.key
                MeshNode.forget(link)
                joinError.value = tr("Cannot connect: {error}", "error" to (e.message ?: tr("Could not connect")).trimEnd().let { if (it.endsWith('.')) it else "$it." }) +
                    " " + tr("Invite links work once and for 30 minutes.")
                done?.invoke(false)
            } finally {
                joining.value = false
                if (polling) start()
            }
        }
    }

    /**
     * A computer's join code: the node runs for the web UI; the person's own phone token comes from
     * `POST /api/mobile/token` through the node's proxy (its secret, and `x-taskdesk: 1` as the web UI asks of every
     * write). Then the node starts again for the phone listener (`MeshNode.ensure` with the new link: same control, same
     * keys, no join key).
     */
    private suspend fun phoneToken(link: MeshLink, node: MeshNode.Running): Pairing = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
        val req = okhttp3.Request.Builder().url("http://${node.listen}/api/mobile/token")
            .header(MeshNode.HEADER, node.secret)
            .header("x-taskdesk", "1")
            .post("{}".toRequestBody("application/json".toMediaType()))
            .build()
        val final = Api.http.newCall(req).execute().use { r -> Pairing.fromTokenReply(link.control, r.code, r.body?.string().orEmpty()) }
        MeshNode.ensure(final.mesh!!, null)
        final
    }

    /** A pairing worked: the server is saved (a known one keeps its place) and becomes the current one. */
    private fun paired(p: Pairing) {
        joinError.value = null
        addingServer.value = false
        val id = SavedServers.add(ctx, p)
        moveTo(id, p)
    }

    /** "Try the demo": sample tasks answered inside the app (Demo.kt), until the person leaves it in Settings. */
    fun tryDemo() {
        Demo.reset()
        moveTo(SavedServers.DEMO, Pairing.demo)
    }

    /**
     * Another saved server becomes the current one (Settings › Environments, the task list's switcher). The old server stops
     * pushing to this phone (the seal key stays), its state on the phone is put aside and the new one's comes back
     * (ServerFiles), the list and me load again. Refused while a voice message is going out (it belongs to the old
     * server): false, with a note.
     */
    fun switchServer(id: String): Boolean {
        if (id == currentServer.value) return true
        val p = switchable(id) ?: return false
        moveTo(id, p)
        return true
    }

    /** The saved server `id` when the app can switch to it now, else null with a note. */
    private fun switchable(id: String): Pairing? {
        if (VoiceOutbox.onItsWay()) { toast.value = Toast(tr("A voice message is still going out. Switch when it is sent.")); return null }
        val p = SavedServers.pairing(ctx, id)
        if (p == null) toast.value = Toast(tr("This phone cannot read the key of that server any more. Remove it and connect again."))
        return p
    }

    /**
     * Takes a server off this phone (web/servers.ts removeServer): the current one hands over to the next (or the one
     * before); the last one is a full disconnect (the pairing screen), and only then does the push seal key go.
     */
    fun removeServer(id: String): Boolean {
        val r = Servers.remove(servers.value, currentServer.value, id) { it.id }
        val p = SavedServers.pairing(ctx, id)
        if (r.list.isEmpty()) {
            disconnectAll(p)
            return true
        }
        if (id == currentServer.value) {
            val nextId = r.current ?: return false
            val next = switchable(nextId) ?: return false
            // Off the list first, so the switch's push registration (Push.register: every saved server) leaves it out.
            SavedServers.remove(ctx, id)
            moveTo(nextId, next)
        } else SavedServers.remove(ctx, id)
        // Only this server stops pushing; its notifications and its own seal key go.
        if (p != null) viewModelScope.launch { Push.stop(ctx, p); p.mesh?.let { m -> MeshNode.forget(m) } }
        Push.clearShown(ctx, id)
        ServerFiles.drop(ctx, id)
        servers.value = SavedServers.list(ctx)
        return true
    }

    /**
     * A notification's button of a server the app had to switch to first (TaskdeskMessaging: a Taskdesk-network server
     * that was not the current one): done here, after the switch. A reply that did not go out waits in the reply box.
     */
    fun notificationAction(action: String, taskId: String, askId: String?, answer: String?, typed: String?, sid: String?) {
        val p = pairing.value?.takeUnless { it.isDemo } ?: return
        viewModelScope.launch {
            val r = runCatching { dev.taskdesk.mobile.push.NotificationActions.perform(Api(p), action, taskId, askId, answer, typed) }
            androidx.core.app.NotificationManagerCompat.from(ctx).cancel(Push.tag(sid, taskId), 1)
            r.onFailure { e ->
                if (!typed.isNullOrEmpty()) Drafts.restore(ctx, taskId, typed)
                toast.value = Toast(e.message ?: tr("Did not go through."))
            }
            refresh()
        }
    }

    /** Disconnect: the current server is removed (the next saved one takes over); the demo is left. */
    fun unpair() {
        val id = currentServer.value
        if (id == null || id == SavedServers.DEMO) { moveTo(null, null, keepOld = false); return }
        removeServer(id)
    }

    /** The last server goes: nothing of it stays on the phone. */
    private fun disconnectAll(p: Pairing?) {
        if (p != null && !p.isDemo) viewModelScope.launch { Push.unregister(ctx, p) }
        runCatching { androidx.core.app.NotificationManagerCompat.from(ctx).cancelAll() }
        p?.mesh?.let { m -> viewModelScope.launch { MeshNode.forget(m) } }
        vault.forgetAll()
        moveTo(null, null, keepOld = false)
        servers.value.forEach { SavedServers.remove(ctx, it.id) }
        ServerFiles.dropAll(ctx)
        cache.clear()
        Drafts.clear(ctx); VoiceOutbox.clear()
        servers.value = SavedServers.list(ctx)
    }

    /**
     * The app moves to another server (`id` saved already), the demo, or none (null). `keepOld`: the old server's state
     * on the phone is put aside for when it is current again (ServerFiles), else it goes.
     */
    private fun moveTo(id: String?, next: Pairing?, keepOld: Boolean = true) {
        val oldId = currentServer.value
        val old = pairing.value
        if (oldId != id) {
            notificationTap.value = null
            // Every saved server keeps pushing to this phone (docs/multi-server-push.md): nothing to stop here.
            Passwords.reset()
            if (keepOld && oldId != null && oldId != SavedServers.DEMO) ServerFiles.stash(ctx, oldId) else ServerFiles.clearLive(ctx)
            if (id != null && id != SavedServers.DEMO) ServerFiles.restore(ctx, id)
            VoiceOutbox.reload(ctx)
            vault.switched()
            // The node of another network stops when the next one starts (MeshNode.ensure); without one it stops here.
            if (old?.mesh != null && next?.mesh == null) viewModelScope.launch { MeshNode.stop() }
        }
        SavedServers.setCurrent(ctx, id)
        servers.value = SavedServers.list(ctx)
        currentServer.value = id
        browserChecked = false; hasBrowser.value = false; issuesChecked = false; issues.value = null; if (tab.value in setOf(Tab.BOTS, Tab.ISSUES, Tab.INBOX)) tab.value = Tab.TASKS
        inboxChannels.value = false
        openTask.value = null
        pairing.value = next
        tasks.value = if (next != null) cache.tasks() else emptyList()
        savedMe.value = if (next != null) cache.me() else null
        hidden.value = emptySet()
        reportedTimeZone = null
        resetList()
        resetHeadsUp()
        loaded.value = false
        if (next != null) {
            refresh()
            if (!next.isDemo) Push.register(ctx)
        } else addingServer.value = false
    }

    /** A project page or notification loaded this task separately. Keep it across list loads like an archive page. */
    private fun includeTask(t: TaskItem) {
        tasks.value = TaskListMerge.some(tasks.value, listOf(t))
        if (t.status == "archived") archiveStarted = true
    }

    fun openLoaded(t: TaskItem) {
        includeTask(t)
        open(t.id)
    }

    fun open(id: String?) {
        openTask.value = id
        chatLoadGen++
        chatLoaded.value = false
        chatLoadError.value = null
        chatLoggedError = null
        // A task this phone is still starting is not on the server yet: its "seen" would be a 404 (#1106); it is
        // marked by the next list load after its create answered (refreshNow, Unread.seeOpen).
        id?.takeIf { it !in starting }?.let { i -> tasks.value.firstOrNull { it.id == i }?.let { markSeen(it, false) } }
        if (id != null && headsUp.value?.id == id) headsUp.value = null
        events.value = id?.let { Stacks.applyingClosed(cache.events(it), closedFor(it)) }.orEmpty()
        refresh()
    }

    /** Try again after a chat's first load failed (#1417): clears the error so placeholders show while it loads. */
    fun reloadChat() {
        if (openTask.value == null) return
        chatLoadGen++
        chatLoadError.value = null
        chatLoggedError = null
        refresh()
    }

    /** Polls while the app is in front (MainActivity onStart / onStop). */
    fun start() {
        // The demo answers /api/vault itself (its card payment asks for an approval).
        vault.start()
        if (poller?.isActive == true) return
        // Back in front: every saved server that is reachable gets the push registration again (Push dedupes).
        Push.register(ctx)
        reportedTimeZone = null
        // What the app knew before it went away is old: sends wait for the connection (Api.sendRaw) instead of being
        // refused as view only, until a list load that waited and failed says the server is really away.
        offline.value = false
        updating.value = true
        poller = viewModelScope.launch {
            // The phone changed networks (MeshNode.changed): load the list and the open chat at once and a few times
            // more while the new path forms, so "offline" goes away within a second or two of the network.
            launch {
                MeshNode.changed.collect {
                    for (wait in longArrayOf(300, 1_000, 1_500, 2_000, 3_000)) {
                        delay(wait)
                        refreshNow()
                        if (!offline.value) break
                    }
                }
            }
            while (isActive) {
                refreshNow()
                delay(4_000)
            }
        }
    }

    fun stop() { poller?.cancel(); poller = null; vault.stop() }

    fun refresh() { viewModelScope.launch { refreshNow() } }

    /** A notification's Copy (TaskdeskMessaging, `open: clipboard`): that clip into the clipboard. */
    fun copyClip(id: String) {
        val p = pairing.value ?: return
        viewModelScope.launch { runCatching { val api = Api(p); api.clipboard(id)?.let { putClip(api, it, again = true) } } }
    }

    private suspend fun putClip(api: Api, c: dev.taskdesk.mobile.api.Clip, again: Boolean) {
        if (!ClipboardCopy.put(getApplication(), c.id, c.text, again)) return
        runCatching { api.clipboardCopied(c.id) }
        toast.value = Toast(tr("Copied to your clipboard"))
    }

    private var reportedTimeZone: Pair<Pairing, String>? = null
    private var timeZoneReport: Job? = null

    /** The foreground list poll reports once per connection and zone, and tries again if a send fails. */
    private fun reportTimeZone(p: Pairing, api: Api) {
        if (poller?.isActive != true || pairing.value != p || p.isDemo || timeZoneReport?.isActive == true) return
        val id = TimeZone.getDefault().id
        val report = p to id
        if (reportedTimeZone == report) return
        reportedTimeZone = report
        timeZoneReport = viewModelScope.launch {
            val failure = runCatching { api.setTimeZone(id) }.exceptionOrNull()
            // Older servers do not have the route. Retry only other errors.
            if (failure != null && (failure as? ApiException)?.code != 404 && reportedTimeZone == report) reportedTimeZone = null
        }
    }

    // Mine needs the viewer before it can show any rows. Ask alongside the list, even when a
    // notification also opens a long chat. Overlapping refreshes share one attempt.
    private var viewerLoad: Job? = null
    private fun loadViewer(p: Pairing, api: Api) {
        if (me.value != null || viewerLoad?.isActive == true) return
        viewerLoad = viewModelScope.launch {
            val m = runCatching { api.me() }.getOrNull() ?: return@launch
            if (!isActive || pairing.value != p || me.value != null) return@launch
            me.value = m
            cache.saveMe(m)
            savedMe.value = m
            readTeam(api)
            if (!isActive || pairing.value != p) return@launch
            val page = runCatching { api.todos() }.getOrNull() ?: return@launch
            if (isActive && pairing.value == p) {
                todos.value = page
                todosLoaded.value = true
            }
        }
    }

    private suspend fun refreshNow() {
        val p = pairing.value ?: return
        val gen = chatLoadGen
        val api = Api(p)
        try {
            loadViewer(p, api)
            val (got, etag) = api.tasks(listEtag)
            // Another server became current meanwhile: this answer is not for it.
            if (pairing.value != p) return
            reportTimeZone(p, api)
            listEtag = etag
            if (got != null) {
                // Once the server lists a task this phone started, it is no longer starting.
                got.forEach { starting.remove(it.id) }
                // Archived tasks stay only when this run loaded them in pages (an old saved list may have stale ones).
                val list = TaskListMerge.loaded(if (archiveStarted) tasks.value.filter { it.id !in starting } else emptyList(), got)
                tasks.value = withStarting(list)
                val hu = Priority.headsUp(list, headsUpKeys, headsUp.value, openTask.value, headsUpLater, System.currentTimeMillis().toDouble())
                headsUpKeys = hu.keys
                headsUp.value = hu.show
                cache.saveTasks(list)
            }
            loaded.value = true
            val list = tasks.value
            // The open chat's news is seen: mark it read with every load, not only when it opened (#1106).
            openTask.value?.let { id -> list.firstOrNull { it.id == id }?.takeIf { Unread.seeOpen(it, viewer.person ?: "", id in starting) }?.let { markSeen(it, false) } }
            openTask.value?.takeIf { NewTaskRules.canRead(it, starting.keys) }?.let { id ->
                // A notification can outlive the task's place on the active list. Ask for that one task
                // before loading its chat, so an archived task still has a title and working controls.
                if (list.none { it.id == id }) {
                    if (gen != chatLoadGen) return
                    val task = try { api.task(id) } catch (e: ApiException) {
                        if (pairing.value != p || gen != chatLoadGen) return
                        if (e.code != 404) throw e
                        if (NewTaskRules.notYet(e.code, id, startedAt, System.currentTimeMillis())) return
                        open(null)
                        toast.value = Toast(tr("This chat is no longer available."))
                        return
                    }
                    if (pairing.value != p || gen != chatLoadGen || task.id != id) return
                    includeTask(task)
                }
                // A task this phone just started may not be on the server yet: its 404 waits for the next poll (#1106).
                val wantFolded = (TurnFold.Mode.of(me.value?.chatSteps) ?: TurnFold.Mode.FOLD) == TurnFold.Mode.FOLD
                val ev = try { api.events(id, folded = wantFolded) } catch (e: ApiException) { if (NewTaskRules.notYet(e.code, id, startedAt, System.currentTimeMillis())) null else throw e }
                if (ev != null && pairing.value == p) {
                    VoiceOutbox.settle(id, ev)
                    if (gen == chatLoadGen && openTask.value == id) {
                        events.value = Stacks.applyingClosed(ev, closedFor(id))
                        chatLoaded.value = true
                        chatLoadError.value = null
                        chatLoggedError = null
                        cache.saveEvents(id, ev)
                    }
                }
            }
            // The reads worked: an error line an earlier read left goes (it stayed until the app restarted, #1106).
            error.value = NewTaskRules.afterGoodRead(error.value, readError)
            readError = null
            if (offline.value) error.value = null
            offline.value = false
            if (!browserChecked) runCatching { hasBrowser.value = api.hasBrowser() || me.value?.multiplayer == true; browserChecked = true }
            // The Issues tab: checked once, then read with every poll while it is open.
            if (!issuesChecked || tab.value == Tab.ISSUES) readIssues(api)
            // clipboard_set (server/clipboard.ts): the poll runs only while the app is in front, so an agent's text for the
            // phone lands in its clipboard right away.
            runCatching { api.clipboardPending()?.let { putClip(api, it, again = false) } }
            // The Bots section: read every 20 s while the task list is in front.
            val now = System.currentTimeMillis()
            // Projects change on the computer: read once a minute (and with pull to refresh); 404 = an older server.
            if (now - projectsAt > 60_000) {
                projectsAt = now
                runCatching { val info = api.projects(); if (pairing.value == p) projects.value = info }
                // The person's own list settings (Sort by urgency, Show Bots, Only my tasks, Developer), changed on another device.
                readPersonal(api, p)
            }
            if ((tab.value == Tab.TASKS || tab.value == Tab.BOTS) && openTask.value == null && now - botsAt > 20_000) {
                botsAt = now
                runCatching { bots.value = api.bots() }
            }
        } catch (e: ApiException) {
            if (pairing.value != p) return
            // Code 0: no answer at all (Api.sendRaw); else the Taskdesk answered with an error.
            if (e.code == 0) { offline.value = true; loaded.value = true } else { error.value = e.message; readError = e.message }
            failChatLoad(gen, e)
        } catch (e: Exception) {
            if (e is kotlinx.coroutines.CancellationException) throw e
            if (pairing.value != p) return
            ErrorLog.add("Reading chats failed", e)
            // Out of reach (no tailnet, the Taskdesk is down): view only with what the cache has.
            offline.value = true
            loaded.value = true
            failChatLoad(gen, e)
        } finally {
            updating.value = false
        }
    }

    /** Records a chat load failure in the bug report's ErrorLog (once per failure) and surfaces it when nothing loaded yet (#1417). */
    private fun failChatLoad(gen: Int, e: Throwable) {
        if (gen != chatLoadGen) return
        val id = openTask.value ?: return
        val msg = ChatLoad.errorMessage(e)
        if (chatLoggedError != msg) {
            chatLoggedError = msg
            ErrorLog.add(ChatLoad.logLine(id, chatLoaded.value, e), if (e is ApiException) null else e)
        }
        if (!chatLoaded.value) chatLoadError.value = msg
    }

    /** A reply from the box. It answers the open question card (`askId`), as on the web. `files`: attachments, saved
     *  first and named in the message. `voice`: a recording (WAV), sent as a voice message. `failed` gets the text back. */
    fun reply(text: String, askId: String? = null, files: List<Uri> = emptyList(), voice: ByteArray? = null, failed: (String) -> Unit = {}) {
        val p = pairing.value ?: return
        val id = openTask.value ?: return
        val serverId = currentServer.value
        if (text.isBlank() && files.isEmpty() && voice == null) return
        // A voice message goes through the outbox: kept until Taskdesk has it, also while offline or across a restart.
        if (voice != null && files.isEmpty()) { VoiceOutbox.send(ctx, id, voice, text, askId); return }
        if (offline.value) { failed(text); return }
        sending.value = true
        viewModelScope.launch {
            try {
                // In the task's send order (like WhatsApp): a text sent while a voice message or files still upload
                // reaches Taskdesk after them (web/optimistic.ts afterPrevious, iPhone SendOrder).
                inOrder(id) {
                    val api = Api(p)
                    val paths = files.map { upload(api, it) }
                    val v = voice?.let { api.voice(it).id }
                    api.reply(id, Attachments.compose(text, paths), askId = askId, voice = v)
                }
                refreshNow()
            } catch (e: Exception) {
                if (e !is ApiException) ErrorLog.add("Reply failed", e)
                if (currentServer.value == serverId) {
                    error.value = e.message
                    failed(text)
                } else if (serverId != null) {
                    // The old composer's callback writes live preferences, which now belong to another server.
                    runCatching { ServerFiles.restoreReply(ctx, serverId, id, text) }
                        .onFailure { ErrorLog.add("Could not restore reply", it) }
                }
            } finally {
                sending.value = false
            }
        }
    }

    /** One task's sends, one after the other (a fair Mutex: in the order they were sent), voice messages too (VoiceOutbox). */
    private suspend fun <T> inOrder(taskId: String, block: suspend () -> T): T = SendOrder.run(taskId, block)

    /** Saves one shared or picked file on the Taskdesk; its path goes into the message. */
    private suspend fun upload(api: Api, uri: Uri): String {
        val cr = ctx.contentResolver
        val name = FileNames.of(ctx, uri)
        val bytes = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { cr.openInputStream(uri)?.use { it.readBytes() } }
            ?: throw IllegalStateException(tr("Could not read {name}.", "name" to name))
        if (bytes.size > MAX_UPLOAD) throw IllegalStateException(tr("{name} is larger than 50 MB.", "name" to name))
        return api.upload(bytes, name).path
    }

    /** Dictation: the recording as text for the reply box. */
    fun dictate(wav: ByteArray, done: (String) -> Unit) {
        val p = pairing.value ?: return
        viewModelScope.launch {
            try {
                val api = Api(p)
                val raw = api.dictate(wav)
                // Then Taskdesk's AI clean-up, like the iPhone's Dictation.swift; the raw text wins when it fails.
                done(if (raw.isBlank()) raw else runCatching { api.cleanup(raw) }.getOrNull()?.ifBlank { null } ?: raw)
            } catch (e: Exception) { error.value = e.message }
        }
    }

    /** The model of a task: a model of a provider, or Automatic (`provider` "auto"). */
    fun setModel(id: String, provider: String, model: String?) {
        val body: Map<String, Any?> = if (provider == "auto") mapOf("provider" to "auto") else mapOf("provider" to provider, "model" to model)
        action(id, "model", body) { toast.value = Toast(tr("Model changed")) }
    }

    /** The model's options of a task (reasoning, speed, …): the whole set of picks, {} = the model's defaults. */
    fun setTraits(id: String, traits: Map<String, kotlinx.serialization.json.JsonPrimitive>) {
        action(id, "traits", mapOf("traits" to traits))
    }

    /** Automatic's mode for this task only (`economy`, `balanced`, `quality`; POST /api/tasks/:id/route-mode). */
    fun setRouteMode(id: String, mode: String) {
        tasks.value = tasks.value.map { if (it.id == id && it.route != null) it.copy(route = it.route.copy(mode = mode)) else it }
        action(id, "route-mode", mapOf("mode" to mode))
    }

    /** Continues a limited chat on another ready provider (POST /api/tasks/:id/model with model ""). */
    fun continueOn(id: String, offer: dev.taskdesk.mobile.api.LimitOffer, done: (Boolean) -> Unit) {
        act(id, "model", mapOf("provider" to offer.id, "model" to "")) { ok ->
            if (ok) toast.value = Toast(tr("Switched to {name}", "name" to offer.name))
            done(ok)
        }
    }

    /** Linear issues mentioned in this chat (GET /api/tasks/:id/linear). */
    suspend fun linearIssues(id: String): List<dev.taskdesk.mobile.api.LinearIssue> {
        val p = pairing.value?.takeUnless { it.isDemo } ?: return emptyList()
        return runCatching { Api(p).linearIssues(id) }.getOrDefault(emptyList())
    }

    /** Ready providers offered to continue a limited chat (GET /api/providers?offersFor=...). */
    suspend fun limitOffers(provider: String?, away: Boolean): List<dev.taskdesk.mobile.api.LimitOffer> {
        val p = pairing.value?.takeUnless { it.isDemo } ?: return emptyList()
        return runCatching { Api(p).limitOffers(provider, away) }.getOrDefault(emptyList())
    }

    /** The latest unanswered, unclosed question card of a priority task, for Quick answer on the heads-up banner. */
    suspend fun openAskOf(taskId: String): Pair<String, String?>? {
        val p = pairing.value ?: return null
        val evs = runCatching { Api(p).events(taskId) }.getOrNull() ?: return null
        for (i in evs.lastIndex downTo 0) {
            val e = evs[i]
            if (e.kind == "ask" && e.answered != true && e.closed == null) return e.id to e.question
            if (e.kind == "done" || e.kind == "error") return null
        }
        return null
    }

    /** Sends a quick answer directly from the priority heads-up banner (web/Peek.tsx). */
    suspend fun quickAnswer(t: TaskItem, text: String, askId: String): String? {
        val p = pairing.value ?: return tr("Offline")
        return try {
            Api(p).reply(t.id, text, mode = "continue", askId = askId)
            laterHeadsUp()
            toast.value = Toast(tr("Sent to {title}.", "title" to t.title))
            refresh()
            null
        } catch (e: Exception) {
            e.message ?: tr("Could not send")
        }
    }

    /** False until the first model list answered (or failed): an empty picker before it means "still loading". */
    val modelsLoaded = MutableStateFlow(false)
    /** True while New task reads its folders and places (it shows their place shimmering). */
    val newTaskLoading = MutableStateFlow(false)

    fun loadModels() {
        val p = pairing.value ?: return
        viewModelScope.launch {
            runCatching { models.value = Api(p).models() }
            modelsLoaded.value = true
            // Their names and logos for the picker's tabs.
            if (providers.value.isEmpty()) runCatching { providers.value = Api(p).providers() }
        }
        // An older server has no favourites route: the picker works without them.
        viewModelScope.launch { runCatching { favorites.value = Api(p).favorites() } }
    }

    /** ♥ on a model row: add or remove it, the whole list saved; back as it was when the save fails. */
    fun toggleFavorite(f: ModelRows.Pick) {
        val p = pairing.value ?: return
        val was = favorites.value
        val next = if (f in was) was - f else was + f
        favorites.value = next
        viewModelScope.launch { runCatching { Api(p).setFavorites(next) }.onFailure { favorites.value = was } }
    }

    /** Shared server: the people and the broken logins (read with /api/me and when Settings opens). */
    fun loadTeam() {
        val p = pairing.value ?: return
        viewModelScope.launch { readTeam(Api(p)) }
    }

    private suspend fun readTeam(api: Api) {
        if (me.value?.multiplayer != true && pairing.value?.isDemo != true) { people.value = emptyMap(); brokenLogins.value = 0; return }
        runCatching { people.value = api.listPeople().associateBy { it.id } }
        runCatching { brokenLogins.value = api.loginsBroken() }
    }

    fun loadMe() {
        val p = pairing.value ?: return
        viewModelScope.launch { runCatching { me.value = Api(p).me() } }
    }

    /** True while Refresh asks the server for new numbers (the button shows it). */
    val usageRefreshing = MutableStateFlow(false)
    /** False until the first usage load answered (or failed): an empty list before it means "still loading". */
    val usageLoaded = MutableStateFlow(false)

    /** The usage overview. `refresh` (the Refresh button): every account is checked with Claude now, so a limit
     * that is gone (an upgraded plan, a reset) disappears at once; a failure says so instead of keeping old numbers silently. */
    fun loadUsage(refresh: Boolean = false) {
        val p = pairing.value ?: return
        if (refresh && usageRefreshing.value) return
        if (refresh) usageRefreshing.value = true
        viewModelScope.launch {
            try {
                val a = launch { runCatching { Api(p).accounts(refresh) }.onSuccess { accounts.value = it }.onFailure { if (refresh) toast.value = Toast(tr("Could not check the accounts: {error}", "error" to it.message)) } }
                runCatching { Api(p).providersPage() }.onSuccess { page -> providers.value = page.providers; inUse.value = page.inUse }
                a.join()
            } finally {
                usageLoaded.value = true
                if (refresh) usageRefreshing.value = false
            }
        }
    }

    fun setWorkingChip(on: Boolean) = setting { me.value = me.value?.copy(workingChip = it.setWorkingChip(on)) }
    /** "Steps in the chat": instant (the chat folds at once); a failed call moves it back. */
    fun setChatSteps(mode: String) {
        val before = me.value ?: return
        me.value = before.copy(chatSteps = mode, chatStepsSet = mode)
        val p = pairing.value ?: return
        viewModelScope.launch {
            try { me.value = me.value?.copy(chatSteps = Api(p).setChatSteps(mode)) } catch (e: Exception) { me.value = me.value?.copy(chatSteps = before.chatSteps, chatStepsSet = before.chatStepsSet); error.value = e.message }
        }
    }
    fun setVoice(on: Boolean) = setting { me.value = me.value?.copy(voice = it.setVoice(on)) }
    /** The UI language (I18n.kt): at once here, then saved on the server for every device. */
    fun setLanguage(ctx: android.content.Context, code: String) { I18n.set(ctx, code); setting { it.setLanguage(code); me.value = me.value?.copy(language = code) } }
    /** Settings › Profile › Task names in the app's language: the person's own, on all devices. */
    fun setNamesInAppLanguage(on: Boolean) = setting { me.value = me.value?.copy(namesInAppLanguage = it.setNamesInAppLanguage(on)) }
    /** Settings › Profile › Your name: saved on the server; throws with the server's words when it did not work. */
    suspend fun saveName(name: String): String {
        val p = pairing.value ?: throw IllegalStateException(tr("Not connected"))
        val saved = Api(p).setName(name)
        me.value = me.value?.copy(name = saved)
        return saved
    }
    private fun setting(block: suspend (Api) -> Unit) {
        val p = pairing.value ?: return
        viewModelScope.launch { try { block(Api(p)) } catch (e: Exception) { error.value = e.message } }
    }

    /** False until the first to-do list answered (or failed): an empty list before it means "still loading". */
    val todosLoaded = MutableStateFlow(false)

    fun loadTodos() {
        val p = pairing.value ?: return
        viewModelScope.launch { try { todos.value = Api(p).todos() } catch (e: Exception) { error.value = e.message } finally { todosLoaded.value = true } }
    }

    private fun todoCall(block: suspend (Api) -> Unit): kotlinx.coroutines.Job {
        val p = pairing.value ?: return kotlinx.coroutines.Job().apply { complete() }
        return viewModelScope.launch {
            try { val api = Api(p); block(api); todos.value = api.todos() } catch (e: Exception) { error.value = e.message }
        }
    }

    /** `remind`: the reminder steps (minutes before the due time); without a due date there are none. */
    fun addTodo(text: String, notes: String?, group: String?, due: String?, remind: List<Int> = emptyList()) {
        if (text.isBlank()) return
        todoCall { it.addTodo(buildMap { put("text", text.trim()); if (!notes.isNullOrBlank()) put("notes", notes.trim()); if (group != null) put("group", group); if (due != null) { put("due", due); put("remind", remind) } }) }
    }

    fun editTodo(id: String, text: String, notes: String?, group: String?, due: String?, remind: List<Int> = emptyList()) =
        todoCall { it.editTodo(id, mapOf("text" to text.trim(), "notes" to notes?.trim().orEmpty(), "group" to group, "due" to due, "remind" to if (due != null) remind else emptyList())) }

    fun setTodoDone(id: String, done: Boolean) = todoCall { it.editTodo(id, mapOf("done" to done)) }
    fun deleteTodo(id: String) = todoCall { it.deleteTodo(id) }
    /** A new group; `done` gets it (null when it failed), e.g. to filter by it or put the to-do in it. */
    fun addTodoGroup(name: String, done: (dev.taskdesk.mobile.api.TodoGroup?) -> Unit = {}) {
        if (name.isBlank()) return
        var made: dev.taskdesk.mobile.api.TodoGroup? = null
        todoCall { made = it.addTodoGroup(name.trim()) }.invokeOnCompletion { viewModelScope.launch { done(made) } }
    }
    fun editTodoGroup(g: dev.taskdesk.mobile.api.TodoGroup, name: String, color: String) = todoCall { api ->
        api.editTodoGroup(g.id, name, color)
        toast.value = Toast(tr("Saved"), undo = { todoCall { it.editTodoGroup(g.id, g.name, g.color) } })
    }

    fun deleteTodoGroup(id: String) = todoCall { it.deleteTodoGroup(id) }

    /** The to-do being handed to an agent right now (its row's key or its issue's id; one at a time). */
    val handingTodo = MutableStateFlow<String?>(null)

    /** "Let an agent do it" (web/Todos.tsx) for an own or a done card's to-do: a new task does it and ticks it when
     *  done; its chat opens at once. */
    fun todoToAgent(e: TodoRules.Entry, note: String? = null) {
        val todo: Map<String, Any?> = when {
            e.ownId != null -> mapOf("id" to e.ownId)
            e.taskId != null && e.index != null -> mapOf("task" to e.taskId, "index" to e.index)
            else -> return
        }
        handTodo(e.key, todo, note)
    }

    /** "Let an agent do it" for a to-do of the To-dos tab (an issue): the to-do stays the person's, a new task does it. */
    fun issueToAgent(i: Issue, note: String? = null) = handTodo(i.id, mapOf("id" to i.id), note)

    private fun handTodo(key: String, todo: Map<String, Any?>, note: String?) {
        val p = pairing.value ?: return
        if (offline.value || handingTodo.value != null) return
        handingTodo.value = key
        viewModelScope.launch {
            val api = Api(p)
            try {
                val t = api.todoTask(todo, note)
                runCatching { todos.value = api.todos() }
                if (issues.value != null) readIssues(api)
                setTab(Tab.TASKS)
                open(t.id)
            } catch (ex: Exception) {
                toast.value = Toast(ex.message ?: tr("The agent did not start"))
            } finally {
                handingTodo.value = null
            }
        }
    }

    fun setIssueView(v: IssueView) {
        issueView.value = v
        prefs.edit().putString("issueWho", v.who.name).putString("issueOrder", v.order.name)
            .putBoolean("issueBoard", v.board).putStringSet("issueHidden", v.hidden)
            .putBoolean("issueDesc", v.desc).putString("issueGrouping", v.listGrouping.name)
            .putString("issueBoardGrouping", v.boardGrouping.name).apply()
    }

    fun loadIssues() {
        val p = pairing.value ?: return
        viewModelScope.launch { readIssues(Api(p)) }
    }

    /** A server without the tracker (404), or a phone listener that does not allow it (403), hides the tab. */
    private suspend fun readIssues(api: Api) {
        try {
            issues.value = api.issues()
            issuesChecked = true
        } catch (e: ApiException) {
            if (e.code == 404 || e.code == 403) {
                issues.value = null
                issuesChecked = true
                if (tab.value == Tab.ISSUES) tab.value = Tab.TASKS
            }
            // Else offline or slow: keep what was there, and ask again at the next poll.
        } catch (e: Exception) {
            ErrorLog.add("Reading to-dos failed", e)
        }
    }

    /** Shows the change at once, then the server's version (or the truth again on an error). */
    private fun localIssue(id: String, change: (Issue) -> Issue) {
        val l = issues.value ?: return
        issues.value = l.copy(issues = l.issues.map { if (it.id == id) change(it) else it })
    }

    /** Changes an issue: `fields` as the web sends them (title, notes, status, priority, assignee, group, labels). */
    fun editIssue(i: Issue, fields: Map<String, Any?>, then: (() -> Unit)? = null) {
        val p = pairing.value ?: return
        if (offline.value) return
        localIssue(i.id) { x ->
            var n = x
            (fields["status"] as? String)?.let { s -> n = n.copy(status = s, doneAt = if (s == "done") System.currentTimeMillis().toDouble() else n.doneAt) }
            (fields["title"] as? String)?.let { n = n.copy(text = it) }
            (fields["priority"] as? Int)?.let { n = n.copy(priority = it) }
            if ("assignee" in fields) n = n.copy(assignee = fields["assignee"] as String?)
            if ("group" in fields) n = n.copy(group = fields["group"] as String?)
            if ("due" in fields) n = n.copy(due = fields["due"] as String?)
            @Suppress("UNCHECKED_CAST")
            if ("remind" in fields) n = n.copy(remind = fields["remind"] as? List<Int>)
            n
        }
        viewModelScope.launch {
            val api = Api(p)
            try {
                api.editIssue(i.id, fields)
                then?.invoke()
                issueUndo(api, tr("Saved")) { api.editIssue(i.id, IssueRules.previousFields(i, fields.keys)) }
            } catch (e: Exception) { toast.value = Toast(e.message ?: tr("Not saved")) }
            readIssues(api)
        }
    }

    /** Swipe or tick: done, with Undo (back to the status it had). */
    fun issueDone(i: Issue) {
        editIssue(i, mapOf("status" to "done"))
    }

    private fun issueUndo(api: Api, message: String, action: suspend () -> Unit) {
        toast.value = Toast(message, undo = {
            viewModelScope.launch {
                try { action() } catch (e: Exception) { toast.value = Toast(e.message ?: tr("Not saved")) }
                readIssues(api)
            }
        })
    }

    fun deleteIssue(i: Issue) {
        val api = Api(pairing.value ?: return)
        if (offline.value) return
        viewModelScope.launch {
            try {
                api.deleteIssue(i.id)
                issueUndo(api, tr("Deleted “{text}”", "text" to i.text.take(40))) { api.restoreIssue(i.id) }
            } catch (e: Exception) { toast.value = Toast(e.message ?: tr("Not saved")) }
            readIssues(api)
        }
    }

    fun changeTag(before: IssueLabel?, name: String?, color: String?) {
        val api = Api(pairing.value ?: return)
        val list = issues.value ?: return
        if (offline.value) return
        if (name != null && list.labels.any { it != before && it.name.equals(name, true) }) {
            toast.value = Toast(tr("This tag already exists."))
            return
        }
        viewModelScope.launch {
            try {
                if (name == null && before != null) {
                    val members = list.issues.filter { before.name in it.labels }.map { it.id }.toSet()
                    api.deleteIssueLabel(before.name)
                    issueUndo(api, tr("Tags")) {
                        api.setIssueLabel(before.name, before.color, null)
                        api.issues().issues.filter { it.id in members && before.name !in it.labels }.forEach {
                            api.editIssue(it.id, mapOf("labels" to it.labels + before.name))
                        }
                    }
                } else if (name != null) {
                    val saved = api.setIssueLabel(name, color, before?.name)
                    issueUndo(api, tr("Tags")) {
                        if (before == null) api.deleteIssueLabel(saved.name)
                        else api.setIssueLabel(before.name, before.color, saved.name)
                    }
                }
            } catch (e: Exception) { toast.value = Toast(e.message ?: tr("Not saved")) }
            readIssues(api)
        }
    }

    fun newIssueGroup(name: String, select: (String) -> Unit) {
        val api = Api(pairing.value ?: return)
        if (offline.value) return
        viewModelScope.launch {
            try {
                val existing = issues.value?.groups?.firstOrNull { it.name.equals(name.trim(), true) }
                if (existing != null) { select(existing.id); return@launch }
                val g = api.addIssueGroup(name.trim())
                readIssues(api)
                select(g.id)
                issueUndo(api, tr("New group")) { api.removeIssueGroup(g.id) }
            } catch (e: Exception) { toast.value = Toast(e.message ?: tr("Not saved")) }
        }
    }

    /** A new to-do (the + button). */
    fun addIssue(body: Map<String, Any?>) {
        val p = pairing.value ?: return
        if (offline.value) return
        viewModelScope.launch {
            val api = Api(p)
            try {
                val i = api.addIssue(body)
                readIssues(api)
                issueUndo(api, if (body["tidy"] == true) tr("{key} added: an agent files and labels it", "key" to i.key) else tr("{key} added", "key" to i.key)) { api.deleteIssue(i.id) }
            } catch (e: Exception) {
                toast.value = Toast(e.message ?: tr("Not added"))
            }
        }
    }

    /** Another app shared text or files (the share sheet): "Share to…" asks for New task or one of my tasks. */
    fun share(s: Shared) { sharePick.value = s }
    /** "Share to…" picked New task. */
    fun shareToNew() { val s = sharePick.value ?: return; sharePick.value = null; shared.value = s }
    /** "Share to…" picked one of my tasks: its chat opens with the share in the reply box. */
    fun shareInto(id: String) {
        val s = sharePick.value ?: return
        sharePick.value = null
        sharedInto.value = id to s
        open(id)
    }

    data class Toast(val text: String, val undo: (() -> Unit)? = null, val next: String? = null, val at: Long = System.currentTimeMillis())

    /** The task that waited longest in Needs you, other than this one: the toast's Next. */
    fun nextNeedsYou(after: String?): String? =
        TeamRule.filter(tasks.value, whoNow, viewer).filter { it.id != after && ViewRule.viewOf(it) == View.INPUT && ViewRule.needsYou(it) }.minByOrNull { it.updatedAt }?.id

    /** Runs one call for the task and reads the task again. false: it failed (the error shows). */
    private suspend fun call(block: suspend (Api) -> Unit): Boolean {
        val p = pairing.value ?: return false
        return try {
            block(Api(p))
            refreshNow()
            true
        } catch (e: ApiException) {
            error.value = if (e.code == 403) e.message.takeUnless { it.isNullOrBlank() } ?: tr("Only the owner can do this.") else e.message
            false
        } catch (e: Exception) {
            ErrorLog.add("Call failed", e)
            error.value = e.message
            false
        }
    }

    fun action(id: String, name: String, body: Map<String, Any?> = emptyMap(), then: (() -> Unit)? = null) {
        viewModelScope.launch { if (call { it.action(id, name, body) }) then?.invoke() }
    }

    /** A Bot's sheet: one task action (`bot`, `rename`, `run-job`, `pause-job`, `resume-job`); `done` says whether it
     *  worked. The Bots are read again after it, so the sheet shows the change. */
    fun botAction(id: String, name: String, body: Map<String, Any?>, done: (Boolean) -> Unit = {}) {
        viewModelScope.launch {
            var answer: String? = null
            val ok = call { answer = it.action(id, name, body) }
            if (ok) readBots()
            // A higher budget an agent asked for is only a card (server routes/tasks.ts `budgetAsked`): say so.
            if (ok) BotRules.budgetAsked(answer)?.let { toast.value = Toast(it) }
            done(ok)
        }
    }

    /** The Bots now (a Bot's sheet opens; the list reads them every 20 s on its own). */
    fun loadBots() { viewModelScope.launch { readBots() } }
    private suspend fun readBots() {
        val p = pairing.value ?: return
        runCatching { bots.value = Api(p).bots(); botsAt = System.currentTimeMillis() }
    }

    private fun decided(id: String, text: String, undo: (() -> Unit)? = null, leave: Boolean = false) {
        val next = nextNeedsYou(id)
        // Settings › Sessions: the next task opens at once after Archive or a reminder.
        if (leave && autoNext.value && next != null) { toast.value = Toast(text, undo); open(next); return }
        toast.value = Toast(text, undo, next)
        if (leave && openTask.value == id) open(null)
    }

    /** A card of the decision stack (docs/cards.md "Decision stack"): the server checks the card's version and who
     *  decided first; a refusal shows as the error and brings the card back (`failed`). Undo in the toast takes it back. */
    fun stackPick(id: String, stack: ChatEvent, card: dev.taskdesk.mobile.api.StackCard, option: Int, note: String?, skip: List<Int>, failed: () -> Unit) {
        val body = buildMap<String, Any?> {
            put("stack", stack.id); put("card", card.id); put("option", option); put("rev", card.rev)
            if (note != null) put("note", note)
            if (skip.isNotEmpty()) put("skip", skip)
        }
        viewModelScope.launch {
            if (call { it.action(id, "stack-pick", body) }) {
                val hasNote = !note.isNullOrBlank()
                val msg = if (option == Stacks.SKIP && !hasNote) tr("Skipped {card}", "card" to card.id)
                else tr("Decided {card}: {label}", "card" to card.id, "label" to if (option == Stacks.SKIP) tr("Instructions only") else (card.options.getOrNull(option)?.label ?: ""))
                toast.value = Toast(msg, { stackUndo(id, stack, card) })
            } else failed()
        }
    }

    /** A question on a decision stack's card (`index` null: the whole card): the agent answers into the card, which
     *  waits at the end of the queue meanwhile (Stacks.queue). `done` says whether the server took it. */
    fun stackAsk(id: String, stack: ChatEvent, card: dev.taskdesk.mobile.api.StackCard, text: String, index: Int?, done: (Boolean) -> Unit = {}) {
        val body = buildMap<String, Any?> {
            put("stack", stack.id); put("card", card.id); put("text", text.trim())
            if (index != null) put("index", index)
        }
        viewModelScope.launch { done(call { it.action(id, "stack-ask", body) }) }
    }

    fun stackUndo(id: String, stack: ChatEvent, card: dev.taskdesk.mobile.api.StackCard) {
        viewModelScope.launch { call { it.action(id, "stack-undo", mapOf("stack" to stack.id, "card" to card.id)) } }
    }

    /** Close a decision stack without deciding the rest: patches it closed at once so it leaves the dock immediately;
     *  `stack-close` runs behind, and a refusal rolls the patch back with the reason as a toast. */
    fun stackClose(id: String, stack: ChatEvent) {
        val reason = tr("Closed by you")
        val title = stack.title ?: tr("Decisions")
        closedStacks = closedStacks + ((id to stack.id) to reason)
        if (openTask.value == id) events.value = Stacks.applyingClosed(events.value, mapOf(stack.id to reason))
        viewModelScope.launch {
            val p = pairing.value
            if (p == null) {
                rollbackStackClose(id, stack.id, tr("Did not go through."))
                return@launch
            }
            try {
                Api(p).action(id, "stack-close", mapOf("stack" to stack.id))
                toast.value = Toast(tr("Closed {title}", "title" to title), undo = { stackReopen(id, stack) })
                refreshNow()
                closedStacks = closedStacks - (id to stack.id)
            } catch (e: ApiException) {
                val msg = if (e.code == 403) e.message.takeUnless { it.isNullOrBlank() } ?: tr("Only the owner can do this.") else (e.message ?: tr("Did not go through."))
                rollbackStackClose(id, stack.id, msg)
            } catch (e: Exception) {
                ErrorLog.add("Call failed", e)
                rollbackStackClose(id, stack.id, e.message ?: tr("Did not go through."))
            }
        }
    }

    private fun rollbackStackClose(id: String, stackId: String, msg: String) {
        closedStacks = closedStacks - (id to stackId)
        if (openTask.value == id) {
            events.value = events.value.map { e -> if (e.id == stackId && e.kind == "stack") e.copy(closed = null) else e }
        }
        toast.value = Toast(tr("Not closed: {error}", "error" to msg))
    }

    private fun stackReopen(id: String, stack: ChatEvent) {
        closedStacks = closedStacks - (id to stack.id)
        viewModelScope.launch { call { it.action(id, "stack-close", mapOf("stack" to stack.id, "reopen" to true)) } }
    }

    /** A card's form sent, or all answers of a card with several questions (`more`, MultiAsk.text): one answer to that card. */
    fun answer(card: ChatEvent, text: String) {
        val id = openTask.value ?: return
        if (text.isBlank()) return
        viewModelScope.launch { if (call { it.reply(id, text, askId = card.id) }) decided(id, tr("Sent")) }
    }

    /** One option (or several of a `multi` card): their replies as one answer to the card. */
    fun pick(card: ChatEvent, indices: List<Int>, onHomeIp: (() -> Unit)? = null) {
        val id = openTask.value ?: return
        val opts = card.options.orEmpty()
        val replies = indices.filter { it in opts.indices && !opts[it].isRemind }.map { opts[it].replyText }
        if (replies.isEmpty()) return
        if (card.proposal?.kind == "bug") { pickBug(id, card, replies.first()); return }
        val openHomeIp = replies.firstOrNull() in setOf("risky-setup", "hard-setup", "block-setup")
        viewModelScope.launch {
            if (call { it.reply(id, Cards.combine(replies), askId = card.id) }) {
                decided(id, Cards.proposalResult(card.proposal, replies.first()))
                if (openHomeIp) onHomeIp?.invoke()
            }
        }
    }

    /** An offer card's option (bug-github, bug-send, bug-look, bug-no, bug-never). "Fix it on GitHub" opens the new task. "See it first" opens the report sheet for the
     *  offered report; the card stays open until it is sent from there. */
    private fun pickBug(id: String, card: ChatEvent, choice: String) {
        viewModelScope.launch {
            var answer: String? = null
            if (!call { answer = it.reply(id, choice, askId = card.id, client = if (choice == "bug-send") clientInfo() else null) }) return@launch
            when (choice) {
                "bug-look" -> BugReports.openOf(answer)?.let { o -> bugAsk.value = BugAsk(o.task ?: id, o.report) }
                    ?: card.proposal?.reportId?.let { r -> bugAsk.value = BugAsk(id, r) }
                "bug-github" -> {
                    val next = BugReports.newTaskOf(answer)
                    toast.value = Toast(BugReports.GITHUB_TOAST)
                    if (next != null) openNew(next)
                }
                "bug-send" -> {
                    val r = runCatching { (dev.taskdesk.mobile.api.json.parseToJsonElement(answer.orEmpty()) as kotlinx.serialization.json.JsonObject)["report"] as? kotlinx.serialization.json.JsonObject }.getOrNull()
                    val status = runCatching { (r?.get("status") as? kotlinx.serialization.json.JsonPrimitive)?.content }.getOrNull()
                    toast.value = Toast(BugReports.toast(status))
                }
                "bug-never" -> toast.value = Toast(tr("No more bug report offers"))
                else -> toast.value = Toast(tr("Not sent"))
            }
        }
    }

    /** Report a bug: Settings (task null), a task's menu, or an offer. The activity takes the screenshot first. */
    fun askBugReport(task: String?, offer: String? = null) { bugAsk.value = BugAsk(task, offer) }

    /** Opens the sheet with the screenshot the activity took (null: none, e.g. a protected page was in front). */
    fun openBugReport(ask: BugAsk, shot: ByteArray?) {
        if (bugAsk.value === ask) bugAsk.value = null
        shotPath = null
        error.value = null
        bugSheet.value = BugSheet(ask.task, ask.offer, shot)
        // The sheet's GitHub line names the repository and whether the person is signed in to GitHub.
        loadBugReports()
        val p = pairing.value ?: return
        val offer = ask.offer ?: return
        viewModelScope.launch {
            runCatching { Api(p).offeredReport(offer) }.onSuccess { r ->
                val now = bugSheet.value
                if (now != null && now.offer == offer) bugSheet.value = BugSheet(now.task ?: r.task, offer, now.shot, r.report?.summary)
            }
        }
    }

    fun closeBugReport() { bugSheet.value = null; shotPath = null }

    fun loadBugReports() {
        val p = pairing.value ?: return
        viewModelScope.launch { runCatching { bugReports.value = Api(p).bugReports() } }
    }

    fun setBugOffers(on: Boolean) = setting { bugReports.value = (bugReports.value ?: BugReportsPage()).copy(offers = it.setBugOffers(on)) }

    /** The phone as the report names it (`client`): never a name or a number of the person. */
    fun clientInfo(): Map<String, String> {
        val dm = ctx.resources.displayMetrics
        val info = runCatching { ctx.packageManager.getPackageInfo(ctx.packageName, 0) }.getOrNull()
        @Suppress("DEPRECATION") val code = info?.let { if (android.os.Build.VERSION.SDK_INT >= 28) it.longVersionCode else it.versionCode.toLong() } ?: 0L
        return mapOf(
            "platform" to "android",
            "version" to BugReports.version(info?.versionName ?: "?", code),
            "device" to BugReports.device(android.os.Build.MANUFACTURER, android.os.Build.MODEL, android.os.Build.VERSION.RELEASE),
            "screen" to "${dm.widthPixels}x${dm.heightPixels} @${"%.2f".format(java.util.Locale.US, dm.density).trimEnd('0').trimEnd('.')}x",
        )
    }

    /** The body for preview and Send; the screenshot is uploaded once. */
    private suspend fun bugBody(api: Api, sheet: BugSheet, form: BugReports.Form): Map<String, Any?> {
        if (form.screenshot && sheet.shot != null && shotPath == null) shotPath = api.upload(sheet.shot, "screenshot.jpg").path
        return BugReports.body(form, clientInfo(), ErrorLog.lines(), sheet.task, if (sheet.shot != null) shotPath else null, sheet.offer)
    }

    /** "See what is sent": the report exactly as it would leave, pretty JSON. */
    fun previewBug(form: BugReports.Form, done: (String) -> Unit) {
        val p = pairing.value ?: return
        val sheet = bugSheet.value ?: return
        viewModelScope.launch {
            try {
                val api = Api(p)
                done(PRETTY.encodeToString(kotlinx.serialization.json.JsonElement.serializer(), api.bugPreview(bugBody(api, sheet, form))))
            } catch (e: Exception) {
                if (e !is ApiException) ErrorLog.add("Bug report preview failed", e)
                error.value = e.message
            }
        }
    }

    /** The fallback (Copy report, Open a prefilled GitHub issue): the report as an issue, built and masked by the server. */
    fun bugIssue(form: BugReports.Form, done: (title: String, body: String, url: String) -> Unit) {
        val p = pairing.value ?: return
        val sheet = bugSheet.value ?: return
        viewModelScope.launch {
            try {
                val api = Api(p)
                val i = api.bugIssue(bugBody(api, sheet, form.copy(screenshot = false)))
                fun str(k: String) = (i[k] as? kotlinx.serialization.json.JsonPrimitive)?.content ?: ""
                done(str("title"), str("body"), str("url"))
            } catch (e: Exception) {
                if (e !is ApiException) ErrorLog.add("Bug report issue text failed", e)
                error.value = e.message
            }
        }
    }

    /** Send: the toast says whether it reached the Taskdesk team or waits on this Taskdesk. */
    fun sendBug(form: BugReports.Form) {
        val p = pairing.value ?: return
        val sheet = bugSheet.value ?: return
        if (offline.value) { error.value = tr("Offline: try again when your Taskdesk answers."); return }
        sending.value = true
        viewModelScope.launch {
            try {
                val api = Api(p)
                val r = api.sendBugReport(bugBody(api, sheet, form))
                closeBugReport()
                toast.value = Toast(BugReports.toast(r.status, r.error))
                runCatching { bugReports.value = api.bugReports() }
                if (sheet.offer != null) refreshNow()
            } catch (e: Exception) {
                if (e !is ApiException) ErrorLog.add("Bug report failed", e)
                error.value = e.message
            } finally {
                sending.value = false
            }
        }
    }

    /** "Take it to GitHub": a new task opens the public issue (no screenshot); the sheet closes and that task opens. */
    fun bugToGithub(form: BugReports.Form) {
        val p = pairing.value ?: return
        val sheet = bugSheet.value ?: return
        if (offline.value) { error.value = tr("Offline: try again when your Taskdesk answers."); return }
        sending.value = true
        viewModelScope.launch {
            try {
                val api = Api(p)
                val next = api.bugToGithub(BugReports.githubBody(form, clientInfo(), ErrorLog.lines(), sheet.task, sheet.offer))
                closeBugReport()
                toast.value = Toast(BugReports.GITHUB_TOAST)
                if (next != null) openNew(next)
                runCatching { bugReports.value = api.bugReports() }
            } catch (e: Exception) {
                if (e !is ApiException) ErrorLog.add("Taking a bug report to GitHub failed", e)
                error.value = e.message
            } finally {
                sending.value = false
            }
        }
    }

    /** Opens a task that was just started (from any tab): the list first, so it is there when the chat opens. */
    fun openNew(id: String) {
        tab.value = Tab.TASKS
        viewModelScope.launch {
            refreshNow()
            open(id)
        }
    }

    /** "?" under an option or a next step: a question on it (empty text: the default "Explain …"); the agent answers
     *  inside the card (server/cardqa.ts). Nothing is picked; the card keeps its buttons. */
    fun explain(cardId: String, index: Int, text: String? = null) {
        val id = openTask.value ?: return
        action(id, "explain", buildMap {
            put("cardId", cardId); put("index", index)
            text?.trim()?.takeIf { it.isNotEmpty() }?.let { put("text", it) }
        })
    }

    /** Next steps of the done card: "here" ones go on in this task; each "new" one starts its own task. This task stays
     *  open (also when every pick was a new task): Archive stays its own click, as on the web and the iPhone. */
    fun next(card: ChatEvent, indices: List<Int>) {
        val id = openTask.value ?: return
        val steps = card.nextSteps.orEmpty()
        val picks = indices.filter { it in steps.indices && !steps[it].isRemind }
        if (picks.isEmpty()) return
        val allNew = picks.all { steps[it].kind == "new" }
        val body: Map<String, Any?> = if (picks.size == 1) mapOf("index" to picks[0]) else mapOf("indices" to picks)
        action(id, "next", body) { decided(id, if (allNew) tr("Started as a new chat") else tr("Sent")) }
    }

    fun todo(index: Int, done: Boolean) {
        val id = openTask.value ?: return
        action(id, "todo", mapOf("index" to index, "done" to done))
    }

    /** A command of a question card (never free text; secret commands stay on the web). */
    fun runCommand(card: ChatEvent, index: Int) {
        val id = openTask.value ?: return
        action(id, "card-command", mapOf("askId" to card.id, "index" to index)) { toast.value = Toast(tr("Command sent")) }
    }

    /** Fork and side both return a chat to open. Never jump away from a chat the person selected meanwhile. */
    fun branch(id: String, eventId: String?) {
        val p = pairing.value ?: return
        viewModelScope.launch {
            var next: ChatHistory.Opened? = null
            var created: TaskItem? = null
            val ok = call { api ->
                val result = if (eventId == null) api.action(id, "side") else api.action(id, "fork", mapOf("eventId" to eventId))
                val opened = dev.taskdesk.mobile.api.json.decodeFromString<ChatHistory.Opened>(result)
                next = opened
                created = runCatching { api.task(opened.newTaskId) }.getOrNull()
            }
            if (!ok || p != pairing.value) return@launch
            val chat = next ?: return@launch
            chat.text?.let { Drafts.set(getApplication(), chat.newTaskId, it) }
            created?.let { includeTask(it) }
            if (openTask.value == id) open(chat.newTaskId)
        }
    }

    /** Archive pages are retained across polls, so remove a deleted row explicitly. */
    fun deleteChat(id: String) {
        val p = pairing.value ?: return
        action(id, "delete") {
            if (p != pairing.value) return@action
            tasks.value = tasks.value.filter { it.id != id }
            Drafts.set(getApplication(), id, "")
            Drafts.setQuote(getApplication(), id, null)
            if (openTask.value == id) open(null)
        }
    }

    fun archiveSide(side: TaskItem) {
        action(side.id, "archive") {
            if (openTask.value == side.id) open(side.sideOf)
            toast.value = Toast(tr("Archived"), undo = { action(side.id, "unarchive") })
        }
    }

    fun archive(id: String) {
        tasks.value.find { it.id == id && it.sideOf != null }?.let { return archiveSide(it) }
        val wf = tasks.value.firstOrNull { it.id == id }?.hasWorkflow == true
        action(id, "archive") { decided(id, if (wf) tr("Back in Scheduled") else tr("Archived"), undo = { action(id, "unarchive") }, leave = true) }
    }

    fun unarchive(id: String) = action(id, "unarchive") { toast.value = Toast(tr("Back in Active")) }

    /** Hides the task until `until` (ms). */
    fun remind(id: String, until: Long) =
        action(id, "remind", mapOf("until" to until)) { decided(id, tr("Reminder set · back {when}", "when" to RemindTimes.text(until)), undo = { action(id, "unremind") }, leave = true) }

    /** The agent's own reminder: a remind option of a card (`askId`, `option`) or a remind step of the done card (`step`).
     *  The server reads its time and keeps its follow-up. */
    fun remindFrom(id: String, from: Map<String, Any?>) =
        action(id, "remind", from) {
            val until = tasks.value.firstOrNull { it.id == id }?.remindAt?.toLong()
            decided(id, until?.let { tr("Reminder set · back {when}", "when" to RemindTimes.text(it)) } ?: tr("Reminder set"), undo = { action(id, "unremind") }, leave = true)
        }

    /** Priority on for `minutes` (null: until turned off), or off (POST /api/tasks/<id>/priority). */
    fun setPriority(id: String, on: Boolean, minutes: Int? = null) {
        val body: Map<String, Any?> = if (!on) mapOf("on" to false) else buildMap { put("on", true); if (minutes != null && minutes > 0) put("minutes", minutes) }
        action(id, "priority", body) { toast.value = Toast(Priority.toast(on, minutes)) }
    }

    /** The banner's Later: hidden for this card; the task stays in Needs you. */
    fun laterHeadsUp() {
        val t = headsUp.value ?: return
        headsUpLater.add(Priority.key(t))
        headsUp.value = null
    }

    fun stop(id: String) = action(id, "stop")
    fun resume(id: String) = action(id, "resume")
    /** A task that waits for room (Task.placeWait, server/placement.ts) starts on the server now, as the web's Start now. */
    fun startNow(id: String) = action(id, "start-now") { toast.value = Toast(tr("Started on the server.")) }
    /** Export as Markdown: the server renders the chat, the file goes to the share sheet (ACTION_SEND) through the FileProvider. */
    fun exportMarkdown(id: String) {
        val p = pairing.value ?: return
        val title = tasks.value.firstOrNull { it.id == id }?.title.orEmpty()
        viewModelScope.launch {
            runCatching {
                val md = Api(p).exportMarkdown(id)
                val dir = java.io.File(ctx.cacheDir, "export").apply { mkdirs() }
                val f = java.io.File(dir, ExportName.of(title)).apply { writeText(md) }
                val uri = androidx.core.content.FileProvider.getUriForFile(ctx, ctx.packageName + ".files", f)
                val send = android.content.Intent(android.content.Intent.ACTION_SEND).setType("text/markdown")
                    .putExtra(android.content.Intent.EXTRA_STREAM, uri).putExtra(android.content.Intent.EXTRA_SUBJECT, title)
                    .addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION)
                ctx.startActivity(android.content.Intent.createChooser(send, null).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK))
            }.onFailure { error.value = it.message }
        }
    }

    fun rename(id: String, title: String) { if (title.isNotBlank()) action(id, "rename", mapOf("title" to title.trim())) }

    /** The folders, places and models for a new task that opens now (in `project`): with nothing shared, a new task
     *  that did not start comes back into it. */
    fun loadNewTask(project: String? = null) {
        val p = pairing.value ?: return
        if (shared.value == null) NewTaskRules.take(waitingDrafts.value, project) { it.projectId }?.let { (d, rest) -> waitingDrafts.value = rest; shared.value = d }
        loadModels()
        newTaskLoading.value = true
        viewModelScope.launch {
            try {
                runCatching { folders.value = Api(p).folders() }.onFailure { error.value = it.message }
                runCatching { places.value = Api(p).places() }
            } finally { newTaskLoading.value = false }
        }
    }

    /** A new task whose start failed (the iPhone's "Not started" alert): why. Its text and files wait in `waitingDrafts`. */
    data class NotStarted(val why: String)
    val notStarted = MutableStateFlow<NotStarted?>(null)
    /** New tasks that did not start: each New task that opens empty takes the first back (`loadNewTask`). */
    val waitingDrafts = MutableStateFlow<List<Shared>>(emptyList())
    /** Tasks shown before Taskdesk has them (New task opens at once): they stay in the list until it answers. */
    private val starting = mutableMapOf<String, TaskItem>()
    /** When this phone started each of its new tasks (ms): a 404 for one of them is "not there yet" for a while
     *  (NewTaskRules.notYet). */
    private val startedAt = java.util.concurrent.ConcurrentHashMap<String, Long>()
    /** The error line's text when a read (refreshNow) put it there: the next read that works takes it away. */
    private var readError: String? = null

    /** The archive's next page: the first when the Archive opens, then one each time its end scrolls into view. */
    fun loadArchive() {
        val p = pairing.value ?: return
        if (archiveLoading || (archiveStarted && !archiveMore.value)) return
        archiveLoading = true
        val first = !archiveStarted
        if (first) archiveMore.value = true  // the list shows its loading rows again on a retry
        viewModelScope.launch {
            try {
                val page = Api(p).archive(if (first) null else archiveCursor)
                if (p != pairing.value) return@launch
                archiveStarted = true
                tasks.value = TaskListMerge.some(tasks.value, page.tasks)
                archiveCursor = page.next
                archiveMore.value = page.next != null
            } catch (e: Exception) {
                ErrorLog.add("Reading the archive failed", e)
                // No endless loading rows: the archive's end stops, and the error line says why.
                archiveMore.value = false
                error.value = e.message ?: tr("Failed.")
            } finally {
                archiveLoading = false
            }
        }
    }

    /** Another Taskdesk (paired, the demo, or none): nothing of the last one stays, like the iPhone's pair/unpair
     *  (`me = nil`). The demo's person, error line and chat must not follow the phone to a real server (#1106). */
    private fun resetList() {
        viewerLoad?.cancel(); viewerLoad = null
        error.value = null; readError = null
        me.value = null; people.value = emptyMap(); brokenLogins.value = 0; personal.value = PersonalPrefs()
        events.value = emptyList(); todos.value = TodosPage(); bots.value = emptyList()
        // Another server: its lists load again, so their screens shimmer again until the first answer.
        modelsLoaded.value = false; usageLoaded.value = false; todosLoaded.value = false
        projects.value = null; projectsAt = 0
        chatLoadGen++; chatLoaded.value = false; chatLoadError.value = null; chatLoggedError = null
        starting.clear(); startedAt.clear(); keptIds.clear()
        listEtag = null
        archiveCursor = null
        archiveStarted = false
        archiveMore.value = true
    }

    /** The ids of new tasks that did not start, by their text (`newTask`). */
    private val keptIds = mutableMapOf<String, String>()

    private fun withStarting(list: List<TaskItem>): List<TaskItem> =
        starting.values.filter { s -> list.none { it.id == s.id } } + list

    /**
     * Starts a task and opens it at once, like the iPhone and the web: the app picks the task's id, shows the task and
     * its message, and uploads the files and creates it in the background. A failure takes it out again, gives the
     * text and files back to New task and says "Not started". A voice task goes through the voice outbox
     * (`newVoiceTask`). `provider`/`model`: the picked model ("auto": Automatic; null: the default).
     */
    fun newTask(prompt: String, cwd: String, place: String?, provider: String? = null, model: String? = null, files: List<Uri> = emptyList(), voice: ByteArray? = null, incognito: Boolean = false, traits: Map<String, kotlinx.serialization.json.JsonPrimitive>? = null, projectId: String? = null, repeatCron: String? = null, done: () -> Unit) {
        val p = pairing.value ?: return
        if ((prompt.isBlank() && voice == null && files.isEmpty()) || (cwd.isBlank() && !incognito)) return
        val project = projectId?.takeIf { !incognito }
        if (voice != null) { newVoiceTask(prompt, cwd, place, provider, model, files, voice, project, done); return }
        val text = prompt.trim()
        // The same text as a task that did not start keeps its id (and so its Idempotency-Key): if that one did start
        // and only its answer was lost, the server answers with it instead of starting a second task (#984).
        val id = keptIds.remove(text)?.takeIf { files.isEmpty() } ?: NewTaskRules.newId()
        val now = System.currentTimeMillis().toDouble()
        startedAt[id] = System.currentTimeMillis()
        starting[id] = TaskItem(id = id, title = NewTaskRules.title(text), cwd = if (cwd == "auto" || incognito) "~" else cwd, status = "working", busy = true, updatedAt = now, incognito = incognito.takeIf { it })
        tasks.value = withStarting(tasks.value)
        inProject(id, project)
        shared.value = null
        done()
        open(id)
        events.value = listOf(ChatEvent(id = "u-$id", at = now, kind = "user", text = text, by = "person", mode = "continue"))
        viewModelScope.launch {
            try {
                val api = Api(p)
                val paths = files.map { upload(api, it) }
                api.newTask(Attachments.compose(text, paths), cwd, place, provider = provider, model = model, id = id, incognito = incognito, traits = traits, projectId = project, repeatCron = repeatCron)
                starting.remove(id)
                refreshNow()
            } catch (e: Exception) {
                // The answer may be what got lost: when the server knows the id, the task did start.
                if (Api(p).taskExists(id) == true) { starting.remove(id); refreshNow(); return@launch }
                starting.remove(id)
                tasks.value = tasks.value.filter { it.id != id }
                if (openTask.value == id) open(null)
                if (files.isEmpty()) keptIds[text] = id
                val why = tr("The chat did not start: {error}", "error" to (e.message ?: tr("no answer.")))
                waitingDrafts.value = waitingDrafts.value + Shared(prompt, files, why, project)
                notStarted.value = NotStarted(why)
            }
        }
    }

    // ---- The task list's swipes and pull to refresh, the chat's own actions, voice messages in the outbox ----

    /** Rows a swipe or the row menu took out at once (the iPhone's Optimistic); they come back when the call failed. */
    val hidden = MutableStateFlow<Set<String>>(emptySet())
    /** Pull to refresh is reading. */
    val refreshing = MutableStateFlow(false)
    /** From the app coming to the front until the first read of the list is through: the list's "Updating…" line. */
    val updating = MutableStateFlow(false)

    init {
        VoiceOutbox.init(app)
        VoiceOutbox.onSent = { refresh() }
    }

    fun pullRefresh() {
        if (refreshing.value) return
        refreshing.value = true
        botsAt = 0
        projectsAt = 0
        viewModelScope.launch { try { refreshNow() } finally { refreshing.value = false } }
    }

    /** A row's swipe or long-press menu: archive, unarchive, remind (in 1 hour) or unremind. The row leaves at once;
     *  Archive and the reminder say so in the toast, with Undo. */
    fun listAction(t: TaskItem, name: String) {
        if (name == "delete") return deleteChat(t.id)
        val id = t.id
        val until = System.currentTimeMillis() + 3_600_000
        hidden.value = hidden.value + id
        viewModelScope.launch {
            val ok = call { it.action(id, name, if (name == "remind") mapOf("until" to until) else emptyMap()) }
            hidden.value = hidden.value - id
            if (!ok) return@launch
            when (name) {
                "archive" -> toast.value = Toast(if (t.hasWorkflow) tr("Back in Scheduled") else tr("Archived"), undo = { action(id, "unarchive") })
                "remind" -> toast.value = Toast(tr("Reminder set · back {when}", "when" to RemindTimes.text(until)), undo = { action(id, "unremind") })
            }
        }
    }

    /** Pin or unpin a task for me (POST /api/tasks/<id>/pin {on}); the list moves it at once. */
    fun setPin(t: TaskItem, on: Boolean) {
        val who = viewer.person ?: ""
        val pins = Pins.after(t, who, on, System.currentTimeMillis().toDouble())
        tasks.value = tasks.value.map { if (it.id == t.id) it.copy(pins = pins, pinned = null) else it }
        act(t.id, "pin", mapOf("on" to on)) { ok -> if (ok) toast.value = Toast(if (on) tr("Pinned") else tr("Unpinned")) else refresh() }
    }

    /** The news time each task was last marked read for (markSeen). */
    private val seenSent = java.util.concurrent.ConcurrentHashMap<String, Double>()

    /** Mark a task read (looked at) or unread for me (POST /api/tasks/<id>/seen {unread}); the title turns bold or plain at once. */
    /** A card's tickbox (Report to Taskdesk on a blocked-site card): the person's own tap, sent at once. */
    fun cardTick(taskId: String, card: ChatEvent, on: Boolean) {
        act(taskId, "card-tick", mapOf("askId" to card.id, "on" to on)) { ok -> if (!ok) refresh() }
    }

    fun markSeen(t: TaskItem, unread: Boolean) {
        val who = viewer.person ?: ""
        if (Unread.isUnread(t, who) == unread) return
        // The open chat is marked read with every list load: once per news time, so a server that does not keep the mark
        // (an older one, the demo before) cannot start a loop of list load, mark read, list load.
        val news = (t.viewAt ?: t.updatedAt)
        if (!unread && seenSent[t.id] == news) return
        if (unread) seenSent.remove(t.id) else seenSent[t.id] = news
        val seen = (t.seen ?: emptyMap()) + (who to if (unread) -1.0 else System.currentTimeMillis().toDouble())
        tasks.value = tasks.value.map { if (it.id == t.id) it.copy(seen = seen) else it }
        act(t.id, "seen", mapOf("unread" to unread)) { ok -> if (!ok) { seenSent.remove(t.id); refresh() } }
    }

    /** One call of the chat (compact, place, send-now, cancel-queued, unremind, …); `done` says whether it went through. */
    fun act(id: String, name: String, body: Map<String, Any?> = emptyMap(), done: (Boolean) -> Unit = {}) {
        viewModelScope.launch {
            val ok = call { it.action(id, name, body) }
            done(ok)
            if (ok) refresh()
        }
    }

    fun loadPlaces() {
        val p = pairing.value ?: return
        viewModelScope.launch { runCatching { places.value = Api(p).places() } }
    }

    /** New task with a voice message: the app picks the task id, the outbox uploads and starts it; a failure keeps the
     *  recording in New task (Send or Delete there). */
    /** A task just started in a project shows under it at once; the next read of the projects confirms it. */
    private fun inProject(id: String, projectId: String?) {
        if (projectId == null) return
        projects.value?.let { projects.value = it.copy(taskProjects = it.taskProjects + (id to projectId)) }
        projectsAt = 0
    }

    private fun newVoiceTask(prompt: String, cwd: String, place: String?, provider: String?, model: String?, files: List<Uri>, voice: ByteArray, projectId: String?, done: () -> Unit) {
        val p = pairing.value ?: return
        val id = "%08x".format(kotlin.random.Random.nextInt())
        startedAt[id] = System.currentTimeMillis()
        sending.value = true
        viewModelScope.launch {
            val paths = try { val api = Api(p); files.map { upload(api, it) } } catch (e: Exception) {
                error.value = e.message; sending.value = false; return@launch
            }
            VoiceOutbox.send(ctx, id, voice, Attachments.compose(prompt, paths), null, VoiceOutbox.NewTask(cwd, place, provider, model, projectId)) { err ->
                sending.value = false
                if (err == null) { inProject(id, projectId); shared.value = null; done(); openNew(id) }
                else error.value = tr("The chat did not start: {error} Your recording is kept in New chat.", "error" to err)
            }
        }
    }

    companion object {
        /** The phone listener's limit for one upload (server/mobile.ts UPLOAD_LIMIT). */
        const val MAX_UPLOAD = 50 * 1024 * 1024
        private val PRETTY = kotlinx.serialization.json.Json { prettyPrint = true }
    }
}

/** The exported chat's file name, the same as the server's (web/exportmd.ts exportFileName). Pure. */
object ExportName {
    fun of(title: String): String {
        val slug = java.text.Normalizer.normalize(title.lowercase(), java.text.Normalizer.Form.NFC)
            .replace(Regex("[^\\p{L}\\p{M}\\p{N}]+"), "-").trim('-')
        // Cut by code point, never through a surrogate pair.
        val cut = if (slug.codePointCount(0, slug.length) > 60) slug.substring(0, slug.offsetByCodePoints(0, 60)) else slug
        return "${cut.trimEnd('-').ifEmpty { "task" }}.md"
    }
}
