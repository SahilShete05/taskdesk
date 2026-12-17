package dev.taskdesk.mobile

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.lifecycle.lifecycleScope
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import android.net.Uri
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationRail
import androidx.compose.material3.NavigationRailItem
import androidx.compose.ui.graphics.vector.ImageVector
import dev.taskdesk.mobile.ui.readablePage
import androidx.compose.material3.Scaffold
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import dev.taskdesk.mobile.api.Api
import dev.taskdesk.mobile.ui.MediaLoader
import dev.taskdesk.mobile.ui.LocalMedia
import dev.taskdesk.mobile.ui.ReplyActions
import dev.taskdesk.mobile.ui.SettingsActions
import dev.taskdesk.mobile.ui.SettingsScreen
import dev.taskdesk.mobile.ui.TodoActions
import dev.taskdesk.mobile.ui.TodosScreen
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import dev.taskdesk.mobile.push.Push
import dev.taskdesk.mobile.ui.CardActions
import dev.taskdesk.mobile.ui.ChatScreen
import dev.taskdesk.mobile.ui.LocalPalette
import dev.taskdesk.mobile.ui.NewTaskScreen
import dev.taskdesk.mobile.ui.TaskActions
import dev.taskdesk.mobile.ui.PairScreen
import dev.taskdesk.mobile.setup.Onboarding
import dev.taskdesk.mobile.setup.OnboardingScreen
import dev.taskdesk.mobile.setup.PhoneSetup
import dev.taskdesk.mobile.setup.SetupChecklistButton
import dev.taskdesk.mobile.setup.ServerWizard
import dev.taskdesk.mobile.ui.TaskListScreen
import dev.taskdesk.mobile.ui.TaskdeskTheme

class MainActivity : ComponentActivity() {
    companion object {
        const val EXTRA_TASK = "taskId"
        const val EXTRA_OPEN = "open"
        const val EXTRA_GRANT = "grant"
        const val EXTRA_CLIP = "clip"
        /** The saved server a notification came from (docs/multi-server-push.md): the app switches to it first. */
        const val EXTRA_SID = "sid"
        /** A notification button of a server the app must switch to first (NotificationActions' action name). */
        const val EXTRA_ACTION = "notifyAction"
    }

    private val store: Store by viewModels()
    /** The shortcuts of a hardware keyboard, handled by the screen while it is shown (Wide.kt `Shortcuts`). */
    private var onShortcut: ((Shortcuts.Key) -> Boolean)? = null
    /** The web's main keys (PhoneKeys.kt): the action and, for a card's number, the number. */
    private var onPhoneKey: ((String, Int) -> Boolean)? = null
    /** Settings › Passwords and keys, Connectors, Environments or Your computer, opened from Settings or a request's notification. */
    private val subpage = kotlinx.coroutines.flow.MutableStateFlow<String?>(null)
    /** A page to open in the preview from a link of the server or a share link (`openNet`), taken by the UI below. */
    private val netPreview = kotlinx.coroutines.flow.MutableStateFlow<dev.taskdesk.mobile.api.TaskItem.PreviewRef?>(null)
    private val netHook: (String) -> Boolean = { url -> openNet(url) }
    /** A pairing or invite link opened from outside, waiting for the person's Connect (handle). */
    private val linkOffer = kotlinx.coroutines.flow.MutableStateFlow<String?>(null)
    /** Android's "may Taskdesk read this one SMS?" screen (SMS User Consent). */
    private val smsConsent = registerForActivityResult(androidx.activity.result.contract.ActivityResultContracts.StartActivityForResult()) { r ->
        dev.taskdesk.mobile.vault.SmsConsent.result(r.resultCode, r.data)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        I18n.init(this) // the app's language before the first frame (I18n.kt)
        enableEdgeToEdge()
        LinkOpening.net = netHook
        // Android gives a recreated activity its original launch intent. A tap (especially a reply) is one-shot.
        if (savedInstanceState == null) handle(intent)
        else if (savedInstanceState.getString(EXTRA_SID) == store.currentServer.value) {
            subpage.value = savedInstanceState.getString(EXTRA_OPEN)
            savedInstanceState.getString(EXTRA_TASK)?.let { if (store.openTask.value == null) store.open(it) }
        }
        Push.register(this)
        // A server setup this phone started goes on (setup/PhoneSetupEngine.kt).
        PhoneSetup.resume()
        setContent {
            TaskdeskTheme {
                val serverKey by store.currentServer.collectAsState()
                // Another server is current: every screen starts fresh, nothing remembered of the last server shows.
                androidx.compose.runtime.key(serverKey) {
                val pairing by store.pairing.collectAsState()
                val servers by store.servers.collectAsState()
                val addingServer by store.addingServer.collectAsState()
                // Notifications are asked once the phone is paired with a real Taskdesk, never before it or in the demo
                // (it sends none): the same moment as on the iPhone (Store.swift start).
                LaunchedEffect(pairing) { if (pairing?.isDemo == false) askForNotifications() }
                // A computer waits to be linked again after its security switch: Your computer opens by itself.
                LaunchedEffect(Unit) { store.vault.askRelink.collect { if (it) { store.vault.askRelink.value = false; store.setTab(Store.Tab.SETTINGS); subpage.value = "mac" } } }
                val tasks by store.tasks.collectAsState()
                val archiveMore by store.archiveMore.collectAsState()
                val loaded by store.loaded.collectAsState()
                val error by store.error.collectAsState()
                val segment by store.segment.collectAsState()
                val open by store.openTask.collectAsState()
                val events by store.events.collectAsState()
                val chatLoaded by store.chatLoaded.collectAsState()
                val chatLoadError by store.chatLoadError.collectAsState()
                val sending by store.sending.collectAsState()
                val toast by store.toast.collectAsState()
                val folders by store.folders.collectAsState()
                val waitingDrafts by store.waitingDrafts.collectAsState()
                val places by store.places.collectAsState()
                val models by store.models.collectAsState()
                val todosLoaded by store.todosLoaded.collectAsState()
                val handingTodo by store.handingTodo.collectAsState()
                val modelsLoaded by store.modelsLoaded.collectAsState()
                val newTaskLoading by store.newTaskLoading.collectAsState()
                val offline by store.offline.collectAsState()
                val me by store.me.collectAsState()
                val savedMe by store.savedMe.collectAsState()
                // The person's language from the server: the same setting the web uses.
                LaunchedEffect(me?.language) { me?.language?.let { I18n.set(this@MainActivity, it); TaskdeskApp.createChannels(this@MainActivity) } }
                val whoPick by store.who.collectAsState()
                // The person's own list settings (PersonalPrefs.kt): Only my tasks keeps the list on Mine.
                val personal by store.personal.collectAsState()
                val who = personal.who(whoPick)
                val tab by store.tab.collectAsState()
                val hasBrowser by store.hasBrowser.collectAsState()
                /** The live view over everything (a card's sign-in page or the chat's globe); "" = what is open. */
                var liveUrl by rememberSaveable { mutableStateOf<String?>(null) }
                // A settings change with Undo (SettingsUndo.kt), in the same toast as a decision's.
                val undoScope = androidx.compose.runtime.rememberCoroutineScope()
                androidx.compose.runtime.DisposableEffect(Unit) {
                    val post: (String, suspend () -> Unit) -> Unit = { text, back -> store.toast.value = Store.Toast(text, undo = { undoScope.launch { runCatching { back() } } }) }
                    SettingsUndo.post = post
                    onDispose { if (SettingsUndo.post === post) SettingsUndo.post = null }
                }
                // Open links in › Server browser (LinkOpening.kt): a tapped link opens in this live view.
                LaunchedEffect(hasBrowser) { LinkOpening.serverBrowser.value = hasBrowser }
                androidx.compose.runtime.DisposableEffect(Unit) {
                    val hook: (String) -> Boolean = { u -> liveUrl = u; true }
                    LinkOpening.live = hook
                    onDispose { if (LinkOpening.live === hook) LinkOpening.live = null }
                }
                val todos by store.todos.collectAsState()
                val issues by store.issues.collectAsState()
                /** The server's welcome tour: asked once per launch and server after the pairing (GET /api/onboarding). */
                var tour by rememberSaveable { mutableStateOf(false) }
                // The tour opened again from Settings › App (a finished tour starts over instead of closing).
                var tourReplay by rememberSaveable { mutableStateOf(false) }
                var tourChecked by rememberSaveable { mutableStateOf<String?>(null) }
                LaunchedEffect(pairing) {
                    val pr = pairing
                    if (pr != null && !pr.isDemo && tourChecked != pr.host) {
                        tourChecked = pr.host
                        tour = runCatching { Onboarding.unfinished(Api(pr)) }.getOrDefault(false)
                    }
                }
                val issueView by store.issueView.collectAsState()
                val bots by store.bots.collectAsState()
                val hiddenRows by store.hidden.collectAsState()
                val refreshing by store.refreshing.collectAsState()
                val updating by store.updating.collectAsState()
                val accounts by store.accounts.collectAsState()
                val providers by store.providers.collectAsState()
                val inUse by store.inUse.collectAsState()
                val favorites by store.favorites.collectAsState()
                val usageRefreshing by store.usageRefreshing.collectAsState()
                val usageLoaded by store.usageLoaded.collectAsState()
                val shared by store.shared.collectAsState()
                val sharePick by store.sharePick.collectAsState()
                val sharedInto by store.sharedInto.collectAsState()
                val autoNext by store.autoNext.collectAsState()
                val sub by subpage.collectAsState()
                val bugSheet by store.bugSheet.collectAsState()
                val bugReports by store.bugReports.collectAsState()
                val bugAsk by store.bugAsk.collectAsState()
                val headsUp by store.headsUp.collectAsState()
                val people by store.people.collectAsState()
                val brokenLogins by store.brokenLogins.collectAsState()
                val loginReturn by store.loginReturn.collectAsState()
                /** The account switcher: "limit" or "login" from a task's limit row, "settings" from Settings. */
                var accountSwitch by rememberSaveable { mutableStateOf<String?>(null) }
                // Report a bug: the screenshot of what is on screen now, then the sheet (the sheet itself is not in it).
                LaunchedEffect(bugAsk) {
                    val ask = bugAsk ?: return@LaunchedEffect
                    val shot = Screenshot.capture(this@MainActivity)?.let { b -> Screenshot.jpeg(b).also { b.recycle() } }
                    store.openBugReport(ask, shot)
                }
                val vaultPage by store.vault.page.collectAsState()
                val macPage by store.vault.mac.collectAsState()
                // While a request for an SMS code is open and the app is in front, listen for the next SMS (Android asks first).
                val smsOpen = vaultPage?.sms?.any { it.state == "pending" } == true
                LaunchedEffect(smsOpen) { if (smsOpen) dev.taskdesk.mobile.vault.SmsConsent.listen(this@MainActivity, smsConsent) }
                LaunchedEffect(sub) { store.vault.openPage(sub != null) }
                // Codes, requests and keys stay out of screenshots and the recent-apps view. The demo's sample requests
                // hold nothing secret, so its approval sheet can be shown (the store screenshots).
                val secret = pairing?.isDemo != true && (sub != null || store.vault.pending(vaultPage).isNotEmpty())
                LaunchedEffect(secret) {
                    if (secret) window.addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
                    else window.clearFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
                }
                var newTask by rememberSaveable { mutableStateOf(false) }
                // Projects (Projects.kt): the project New task starts in, and the project page that is open.
                var newTaskProject by rememberSaveable { mutableStateOf<String?>(null) }
                LaunchedEffect(newTask) { if (!newTask) newTaskProject = null }
                var projectPage by rememberSaveable { mutableStateOf<String?>(null) }
                val projectsInfo by store.projects.collectAsState()
                val foldedProjects by store.foldedProjects.collectAsState()
                // A page of a task's preview: beside the chat when the window has room (a foldable, two screens, a
                // tablet: ui/Beside.kt), else full screen over the chat.
                // Kept across folding and unfolding (the activity starts again), so the page stays open.
                var preview by rememberSaveable(stateSaver = dev.taskdesk.mobile.ui.PreviewRefSaver) { mutableStateOf<dev.taskdesk.mobile.api.TaskItem.PreviewRef?>(null) }
                val split = dev.taskdesk.mobile.ui.rememberSplit()
                // Another task, or no task: the preview closes.
                var previewFor by rememberSaveable { mutableStateOf(open) }
                if (open != previewFor) { previewFor = open; preview = null }
                // A share link or a page of the server tapped anywhere (LinkOpening.net) or opened from outside.
                val netOpen by netPreview.collectAsState()
                LaunchedEffect(netOpen) { netOpen?.let { preview = it; netPreview.value = null } }
                var usageReport by rememberSaveable { mutableStateOf(false) }
                var addAccount by rememberSaveable { mutableStateOf(false) }
                // Something shared from another app: "Share to…" first (below), then New task opens with it when picked.
                LaunchedEffect(shared) { if (shared != null && pairing != null) { store.loadNewTask(); newTask = true } }
                LaunchedEffect(sharePick) { if (sharePick != null && pairing != null) store.setTab(Store.Tab.TASKS) }
                // A pairing or invite link from outside: connect only after the person says so (Pairing.offer).
                // Keep each AlertDialog in its own unconditionally-called composable: Kotlin 2.1's Compose
                // compiler omits the replace group around one-armed conditional AlertDialog calls, so
                // rememberComposableLambda reads the next sibling's slot (ClassCastException on recomposition).
                val offer by linkOffer.collectAsState()
                PairOfferDialog(
                    link = offer,
                    onDismiss = { linkOffer.value = null },
                    onConnect = { link ->
                        linkOffer.value = null
                        // An invite link shows its progress and error in the pairing screen (Store.join).
                        val ok = store.pair(link)
                        if (link.startsWith("taskdesk://pair")) Toast.makeText(this@MainActivity, if (ok) tr("Connected.") else tr("Not a Taskdesk connection link."), Toast.LENGTH_LONG).show()
                    },
                )
                // A new task that did not start (like the iPhone): its text and files go back into New task on a tap.
                val notStarted by store.notStarted.collectAsState()
                NotStartedDialog(
                    info = notStarted,
                    onDismiss = { store.notStarted.value = null },
                    onOpenNew = {
                        store.notStarted.value = null
                        // An open New task keeps the text being typed; the draft waits for the next one.
                        if (!newTask) { store.loadNewTask(); newTaskProject = null; newTask = true }
                    },
                )
                // A wide window (a tablet, an opened foldable, a phone turned): rail, list and chat side by side (Wide.kt).
                val frame = dev.taskdesk.mobile.ui.isWideWindow() && pairing != null
                val fullWidthDefault by Wide.fullWidth(this@MainActivity).collectAsState()
                // "Chat full width": the list hidden beside an open task; kept across a fold, an unfold or a turn.
                var listHidden by rememberSaveable { mutableStateOf(false) }
                var openBefore by rememberSaveable { mutableStateOf(open) }
                LaunchedEffect(open) {
                    // A task opened from elsewhere (a notification, a to-do) shows beside the list.
                    if (frame && open != null && open != openBefore && tab != Store.Tab.TASKS) store.setTab(Store.Tab.TASKS)
                    listHidden = Wide.listHidden(listHidden, openBefore, open, fullWidthDefault)
                    openBefore = open
                }
                var replyFocus by remember { mutableStateOf(0) }
                // The tabs, for the bottom bar (narrow) or the rail (wide) and Ctrl+1…4.
                // On a shared server only what waits for me (a teammate's tasks and Bots that ask others are not counted).
                // Until the app knows who it acts as (GET /api/me, else who it was when the list was saved) the Mine filter
                // cannot work: the list shows its shadow rows and no count, instead of everyone's tasks for a moment
                // before it switches to mine.
                val listMe = me ?: savedMe
                val listTasks = remember(listMe, tasks) { if (listMe == null) emptyList() else ChatHistory.rollUp(tasks) }
                val listLoaded = loaded && listMe != null
                // The tile needs the whole archive count, even when none of its pages have been opened.
                val archiveKey = remember(listTasks) { listTasks.filter { it.status == "archived" }.associate { it.id to it.owner } }
                var counts by remember(pairing, archiveKey, offline) { mutableStateOf<dev.taskdesk.mobile.api.ArchiveCounts?>(null) }
                LaunchedEffect(pairing, listLoaded, archiveKey, offline) {
                    val p = pairing ?: return@LaunchedEffect
                    if (!listLoaded || offline || p.isDemo) return@LaunchedEffect
                    counts = try { Api(p).archiveCounts() }
                    catch (e: kotlinx.coroutines.CancellationException) { throw e }
                    catch (_: Exception) { dev.taskdesk.mobile.api.ArchiveCounts() }
                }
                val needs = TeamRule.needsMe(listTasks, Viewer.of(listMe)).size
                // To-dos: the board (IssuesScreen) when this Taskdesk has it for the phone (GET /api/issues answers), else the plain list.
                val todosTab = if (issues != null) Store.Tab.ISSUES else Store.Tab.TODOS
                // Bots for the person (Show Bots and the server's flag): the Bots tab shows unless hidden on this device.
                val botsOn = personal.botsOn(me?.caps?.bots)
                val hiddenSections by SideHide.hidden.collectAsState()
                val showInbox = personal.inboxOn && pairing?.isDemo == false
                LaunchedEffect(showInbox, tab) { if (!showInbox && tab == Store.Tab.INBOX) store.setTab(Store.Tab.TASKS) }
                val showBotsTab = botsOn
                val showTodosTab = SideHide.isShown(hiddenSections, SideRow.TODOS)
                val showLaterTile = SideHide.isShown(hiddenSections, SideRow.LATER)
                val showScheduledTile = SideHide.isShown(hiddenSections, SideRow.SCHEDULED)
                LaunchedEffect(showBotsTab) { if (!showBotsTab && tab == Store.Tab.BOTS) store.setTab(Store.Tab.TASKS) }
                LaunchedEffect(showTodosTab) { if (!showTodosTab && (tab == Store.Tab.TODOS || tab == Store.Tab.ISSUES)) store.setTab(Store.Tab.TASKS) }
                LaunchedEffect(showLaterTile, showScheduledTile, segment) {
                    if ((segment == Segment.LATER && !showLaterTile) || (segment == Segment.FLOWS && !showScheduledTile)) store.setSegment(Segment.ACTIVE)
                }
                // Chats · Bots · To-dos · Settings (the desktop sidebar's). The server browser is no tab: the Chats
                // screen's globe, a card's sign-in button and Settings open its live view over everything (`liveUrl`).
                val navTabs = listOfNotNull(
                    NavTab(tr("Chats"), dev.taskdesk.mobile.ui.Glyphs.ChatTab, tab == Store.Tab.TASKS, needs) { store.setTab(Store.Tab.TASKS) },
                    if (showBotsTab) NavTab(tr("Bots"), dev.taskdesk.mobile.ui.Glyphs.BotTab, tab == Store.Tab.BOTS,
                        bots.count { it.needsYou && it.channel == null }) { store.setTab(Store.Tab.BOTS) } else null,
                    // The plain list counts its open to-dos (the iPhone's badge); the board has none.
                    if (showTodosTab) NavTab(tr("To-dos"), dev.taskdesk.mobile.ui.Glyphs.TodosTab, tab == Store.Tab.TODOS || tab == Store.Tab.ISSUES,
                        if (issues != null) 0 else TodoRules.entries(todos.todos, tasks, me?.person).size) { store.setTab(todosTab) } else null,
                    if (showInbox) NavTab(tr("Inbox"), dev.taskdesk.mobile.ui.Glyphs.InboxTab, tab == Store.Tab.INBOX, 0) { store.setTab(Store.Tab.INBOX) } else null,
                    NavTab(tr("Settings"), dev.taskdesk.mobile.ui.Glyphs.SettingsTab, tab == Store.Tab.SETTINGS, alert = brokenLogins > 0) { store.setTab(Store.Tab.SETTINGS) },
                )
                // A hardware keyboard (Wide.kt `Shortcuts`; the iPad's keys with Ctrl for ⌘).
                val onKey by androidx.compose.runtime.rememberUpdatedState<(Shortcuts.Key) -> Boolean> { k ->
                    if (pairing == null) false else when (k) {
                        is Shortcuts.Key.Tab -> navTabs.getOrNull(k.index)?.let { t ->
                            // On one page the chat covers the tabs: it closes first.
                            if (!frame) { store.open(null); newTask = false }
                            t.go(); true
                        } ?: false
                        Shortcuts.Key.NewTask -> { store.setTab(Store.Tab.TASKS); if (!newTask) store.loadNewTask(); newTask = true; true }
                        Shortcuts.Key.Refresh -> { store.refresh(); if (open != null && !newTask) replyFocus++; true }
                        Shortcuts.Key.Back -> { onBackPressedDispatcher.onBackPressed(); true }
                        Shortcuts.Key.ToggleList -> if (frame && (open != null || newTask)) { listHidden = !listHidden; true } else false
                        Shortcuts.Key.Archive -> open?.takeIf { !newTask }?.let { id ->
                            if (tasks.firstOrNull { it.id == id }?.status == "archived") store.unarchive(id) else store.archive(id); true
                        } ?: false
                    }
                }
                androidx.compose.runtime.DisposableEffect(Unit) {
                    onShortcut = { k -> onKey(k) }
                    onDispose { onShortcut = null }
                }
                // The web's main keys (PhoneKeys.kt, web/phonekeys.cases.json). H and a card's number go to the open chat.
                var keyLater by remember { mutableStateOf(0) }
                var keyPick by remember { mutableStateOf<Pair<Int, Int>?>(null) }
                val chatOpen = open != null && !newTask && (!frame || tab == Store.Tab.TASKS)
                val onPhone by androidx.compose.runtime.rememberUpdatedState<(String, Int) -> Boolean> { id, n ->
                    if (pairing == null) false else when (id) {
                        "tasks.new" -> { store.setTab(Store.Tab.TASKS); if (!newTask) store.loadNewTask(); newTask = true; true }
                        "tasks.next", "tasks.previous" -> {
                            // The rows as the list shows them: Pinned on top, then the segment's order.
                            val viewer = Viewer.of(listMe)
                            val shown = TeamRule.filter(listTasks, who, viewer).filter { it.id !in hiddenRows }
                            val rows = dev.taskdesk.mobile.ui.listFor(shown, segment, workingChip = me?.workingChip == true, smartOrder = personal.smartOrder, botsOn = botsOn, viewer = viewer)
                            val ids = dev.taskdesk.mobile.ui.sectionsWithPins(rows, shown, segment, viewer.person ?: "").flatMap { it.rows }.map { it.second.id }.distinct()
                            PhoneKeys.step(ids, open, if (id == "tasks.next") 1 else -1)?.let { to ->
                                newTask = false; store.setTab(Store.Tab.TASKS); store.open(to); true
                            } ?: false
                        }
                        "reply.open" -> if (chatOpen) { replyFocus++; true } else false
                        "cards.pick" -> if (chatOpen) { keyPick = ((keyPick?.first ?: 0) + 1) to n; true } else false
                        "task.archive" -> if (chatOpen) onKey(Shortcuts.Key.Archive) else false
                        "task.remind" -> if (chatOpen) { keyLater++; true } else false
                        "task.undo" -> store.toast.value?.undo?.let { u -> store.toast.value = null; u(); true } ?: false
                        "taskdesk.settings" -> { if (!frame) { store.open(null); newTask = false }; store.setTab(Store.Tab.SETTINGS); true }
                        else -> false
                    }
                }
                androidx.compose.runtime.DisposableEffect(Unit) {
                    onPhoneKey = { id, n -> onPhone(id, n).also { if (it) KeyHints.used(this@MainActivity, id) } }
                    onDispose { onPhoneKey = null }
                }
                var newTaskRepeat by remember { mutableStateOf(false) }
                // The task list; with a `pick` it is "Share to…" (a row or Bot takes the share, New task on top).
                val taskListFor: @Composable (dev.taskdesk.mobile.ui.ListPick?) -> Unit = { pick ->
                    TaskListScreen(
                        listTasks, listLoaded, error, segment, store::setSegment,
                        onOpen = { id -> newTask = false; if (pick != null) store.shareInto(id) else store.open(id) },
                        onNew = { if (pick != null) store.shareToNew() else { KeyHints.tapped(this@MainActivity, "new"); store.loadNewTask(); newTaskRepeat = false; newTask = true } },
                        workingChip = me?.workingChip == true, offline = offline, bots = bots,
                        viewer = Viewer.of(listMe), who = who, onWho = store::setWho, people = people,
                        whoShown = personal.whoShown(Viewer.of(listMe).shared), smartOrder = personal.smartOrder, botsOn = botsOn,
                        hidden = hiddenRows, updating = updating, refreshing = refreshing,
                        onRefresh = store::pullRefresh, onRowAction = store::listAction, onPin = store::setPin, onSeen = store::markSeen,
                        archiveMore = archiveMore,
                        archiveLoading = counts == null && pairing?.isDemo == false,
                        archiveTotal = if (pairing?.isDemo == true) archiveKey.size else counts?.total,
                        archiveMine = if (pairing?.isDemo == true) archiveKey.size else counts?.mine,
                        onArchiveMore = store::loadArchive,
                        pick = pick,
                        tailscaleNotice = ServerInfo.tailscaleNotice(pairing?.overTailscale == true),
                        // Two servers or more: the current one's name in the top bar, with the others to switch to.
                        servers = if (pick == null && servers.size >= 2) dev.taskdesk.mobile.ui.ServerChoice.of(servers, serverKey, onSwitch = { store.switchServer(it) }, onAdd = { store.addingServer.value = true }) else null,
                        projects = projectsInfo, foldedProjects = foldedProjects, onFoldProject = store::toggleProject, onSort = store::setListSort,
                        onOpenProject = { pid -> newTask = false; store.open(null); projectPage = pid },
                        onNewInProject = { pid -> store.loadNewTask(pid); newTaskProject = pid; newTaskRepeat = false; newTask = true },
                        onBrowser = if (pick == null && hasBrowser) ({ liveUrl = "" }) else null,
                        showLater = showLaterTile,
                        showScheduled = showScheduledTile,
                        onNewScheduled = if (pick == null) ({ store.loadNewTask(); newTaskProject = null; newTaskRepeat = true; newTask = true }) else null,
                        onScheduleAction = if (pick == null) ({ tid, act, body -> store.act(tid, act, body) {} }) else null,
                    )
                }
                val taskList: @Composable () -> Unit = { taskListFor(null) }
                val media = remember(pairing) { MediaLoader(pairing?.let { Api(it) }, cacheDir) }
                val voiceOn = me?.micShown != false
                // Every link of a message follows Settings › App › Links › Open links in (LinkOpening), like the iPhone's root openURL.
                val links = remember { object : androidx.compose.ui.platform.UriHandler { override fun openUri(uri: String) = LinkOpening.open(this@MainActivity, uri) } }
                CompositionLocalProvider(LocalMedia provides media, androidx.compose.ui.platform.LocalUriHandler provides links) {
                dev.taskdesk.mobile.ui.WideFrame(
                    on = frame,
                    rail = {
                        NavigationRail(containerColor = LocalPalette.current.bg) {
                            navTabs.forEach { t -> NavigationRailItem(selected = t.selected, onClick = t.go, icon = { t.Icon() }, label = { Text(t.label) }) }
                        }
                    },
                    // A preview beside the chat takes the list's place (the iPhone's browser beside the chat does the same).
                    // "Share to…" is the list itself: on a wide window it takes the whole width, not a second list beside it.
                    showList = tab == Store.Tab.TASKS && !(sharePick != null && pairing != null) && !(listHidden && (open != null || newTask)) && !(split != null && preview != null && open != null),
                    list = { CompositionLocalProvider(dev.taskdesk.mobile.ui.LocalOpenTask provides open) { taskList() } },
                ) {
                    when {
                        pairing == null || addingServer -> {
                            val joining by store.joining.collectAsState()
                            val joinError by store.joinError.collectAsState()
                            if (addingServer && pairing != null) {
                                // Add server (Settings › Environments, the list's switcher): the code screen with a way back
                                // (no demo); a pairing adds the server and switches to it.
                                PairScreen(onPair = { store.pair(it) }, onBack = { store.addingServer.value = false; store.joinError.value = null }, joining = joining, joinError = joinError, adding = true)
                            } else {
                                // Not paired: the setup wizard's server phase (setup/ServerWizard.kt); a code from the camera
                                // app or a link opens its invite screen, the new server's join code its progress.
                                ServerWizard(
                                    joining = joining, joinError = joinError,
                                    onPair = { store.pair(it) },
                                    onConnect = { code, done -> if (!store.pair(code, done)) done(false) },
                                    onDemo = store::tryDemo,
                                )
                            }
                        }
                        // The server's welcome tour after the pairing (once per launch while it is not finished).
                        tour && pairing != null && !pairing!!.isDemo -> OnboardingScreen(
                            Api(pairing!!), shared = me?.multiplayer == true, adds = me?.let { it.addsAccounts ?: it.multiplayer } ?: true,
                            replay = tourReplay,
                            onFinish = { task -> tour = false; tourReplay = false; if (task != null) { store.setTab(Store.Tab.TASKS); store.refresh(); store.open(task) } },
                        )
                        preview != null && pairing != null && (split == null || open == null) ->
                            dev.taskdesk.mobile.ui.PreviewScreen(preview!!, pairing!!.takeUnless { it.isDemo }?.let { Api(it) }, pairing!!.isDemo, taskId = open) { preview = null }
                        liveUrl != null -> dev.taskdesk.mobile.ui.LiveBrowserScreen(Api(pairing!!), pairing!!.isDemo, liveUrl!!.ifEmpty { null }, taskId = open) { liveUrl = null }
                        bugSheet != null -> {
                            BackHandler { store.closeBugReport() }
                            dev.taskdesk.mobile.ui.BugReportScreen(
                                bugSheet!!, sending, error, offline,
                                onBack = store::closeBugReport,
                                onPreview = store::previewBug,
                                onSend = store::sendBug,
                                onGithub = store::bugToGithub,
                                onIssue = store::bugIssue,
                                repo = bugReports?.repo,
                                github = bugReports?.github,
                            )
                        }
                        addAccount && pairing != null -> {
                            BackHandler { addAccount = false }
                            dev.taskdesk.mobile.ui.AddAccountScreen(Api(pairing!!), shared = me?.multiplayer == true, adds = me?.let { it.addsAccounts ?: it.multiplayer } == true, onChanged = { store.loadUsage() }, onBack = { addAccount = false })
                        }
                        accountSwitch != null && pairing != null -> {
                            BackHandler { accountSwitch = null }
                            // "login:<task>" / "limit:<task>" from a task's limit row, "settings" from Settings.
                            val switchKind = accountSwitch!!.substringBefore(':')
                            val switchTask = accountSwitch!!.substringAfter(':', "").ifEmpty { null }
                            dev.taskdesk.mobile.ui.AccountSwitchScreen(
                                Api(pairing!!), login = when (switchKind) { "login" -> true; "limit" -> false; else -> null }, offline = offline,
                                taskId = switchTask, taskProvider = switchTask?.let { t -> tasks.firstOrNull { it.id == t }?.provider },
                                onSwitched = { store.refresh(); store.loadUsage() }, onBack = { accountSwitch = null },
                            )
                        }
                        usageReport && pairing != null -> {
                            BackHandler { usageReport = false }
                            dev.taskdesk.mobile.ui.UsageReportScreen(
                                load = { d, m, waitPlans -> Api(pairing!!).usage(d, m, waitPlans) },
                                setPlan = { account, plan -> Api(pairing!!).setUsagePlan(account, plan) },
                                onBack = { usageReport = false },
                                onOpenTask = { tid -> usageReport = false; store.setTab(Store.Tab.TASKS); store.open(tid) },
                                onLimits = { usageReport = false; dev.taskdesk.mobile.ui.SettingsNav.page = "accounts" },
                                people = people,
                            )
                        }
                        sub != null -> {
                            BackHandler { subpage.value = null }
                            if (sub == "mac") dev.taskdesk.mobile.ui.ComputerScreen(store.vault, offline) { subpage.value = null }
                            // Environments, with the network blocks (the old pages Network and "server", Updates and system, open it too).
                            else if (sub == "devices" || sub == "network" || sub == "server") dev.taskdesk.mobile.ui.DevicesScreen(
                                Api(pairing!!), pairing!!, me, windowsOnly = store.vault.computerPlatform == "windows",
                                offline = offline, onDisconnect = { if (servers.size <= 1) subpage.value = null; store.unpair() },
                                servers = dev.taskdesk.mobile.ui.ServerChoice.of(servers, serverKey, onSwitch = { store.switchServer(it) }, onAdd = { store.addingServer.value = true }),
                                onRemove = { store.removeServer(it) },
                            ) { subpage.value = null }
                            else if (sub == "connectors") dev.taskdesk.mobile.ui.ConnectorsScreen(
                                Api(pairing!!), loginReturn, offline, onBroken = { store.brokenLogins.value = it }, onOpenTask = { tid -> subpage.value = null; store.openNew(tid) },
                                vault = if (pairing!!.isDemo) null else store.vault,
                                onGithub = if (pairing!!.isDemo) null else ({ subpage.value = null; dev.taskdesk.mobile.ui.SettingsNav.page = "connector-github" }),
                            ) { subpage.value = null }
                            else dev.taskdesk.mobile.ui.ProtectedScreen(store.vault, isServer = macPage?.side == "server" || me?.multiplayer == true, offline = offline) { subpage.value = null }
                        }
                        // "Share to…": what another app shared, for New task or any session I may write into (like
                        // WhatsApp's chat picker): the task list with its views, the Bots and Mine or Everyone.
                        sharePick != null && pairing != null -> {
                            BackHandler { store.sharePick.value = null }
                            taskListFor(dev.taskdesk.mobile.ui.sharePick(sharePick!!) { store.sharePick.value = null })
                        }
                        // On a wide window the new task and the chat take the right column, beside the list (Tasks only).
                        newTask && (!frame || tab == Store.Tab.TASKS) -> {
                            val close = { newTask = false; newTaskRepeat = false; store.shared.value = null }
                            BackHandler { close() }
                            NewTaskScreen(
                                folders, places, models, providers, favorites, store::toggleFavorite, sending, error, offline, voiceOn, shared,
                                incognitoOn = me?.incognito == true,
                                developer = personal.developer,
                                onBack = close,
                                onDictate = store::dictate,
                                hireApi = if (me?.caps?.bots == true && pairing != null && !pairing!!.isDemo) dev.taskdesk.mobile.api.Api(pairing!!) else null, bots = bots,
                                onStart = { n -> store.newTask(n.prompt, n.cwd, n.place, n.provider, n.modelId, n.files, n.voice, n.incognito, n.traits, n.projectId, n.repeatCron) { newTask = false; newTaskRepeat = false } },
                                onOpenTask = { tid -> close(); store.refresh(); store.open(tid) },
                                project = (newTaskProject ?: shared?.projectId)?.let { pid -> projectsInfo?.projects?.firstOrNull { it.id == pid } },
                                moreWaiting = waitingDrafts.isNotEmpty(),
                                loading = newTaskLoading,
                                modelsLoaded = modelsLoaded,
                                startRepeat = newTaskRepeat,
                                api = pairing?.takeUnless { it.isDemo }?.let { Api(it) },
                            )
                        }
                        open != null && (!frame || tab == Store.Tab.TASKS) -> {
                            val id = open!!
                            BackHandler { store.open(null) }
                            val chat: @Composable () -> Unit = {
                                ChatScreen(
                                    tasks.firstOrNull { it.id == id }, events, sending, error,
                                    boxId = id,
                                    openTask = { tid -> store.setTab(Store.Tab.TASKS); store.open(tid) },
                                    tabs = remember(id, tasks) { tasks.find { it.id == id }?.let { ChatHistory.tabs(it, tasks) }.orEmpty() },
                                    own = tasks.find { it.id == id }?.let { TeamRule.isMine(it, Viewer.of(me)) } == true,
                                    fullContext = personal.fullContext,
                                    people = people.values.toList(),
                                    openChat = store::open,
                                    archiveSide = store::archiveSide,
                                    branch = { eventId -> store.branch(id, eventId) },
                                    deleteChat = { store.deleteChat(id) },
                                    navigate = { page ->
                                        store.open(null)
                                        if (page != "search") {
                                            store.setTab(Store.Tab.SETTINGS)
                                            if (page == "connectors") subpage.value = page
                                            else dev.taskdesk.mobile.ui.SettingsNav.page = page.takeIf { it.isNotBlank() }
                                        }
                                    },
                                    chatLoaded = chatLoaded,
                                    chatSteps = me?.chatSteps,
                                    loadError = chatLoadError,
                                    onRetryLoad = store::reloadChat,
                                    sharedIn = sharedInto?.takeIf { it.first == id }?.second,
                                    onSharedTaken = { store.sharedInto.value = null },
                                    cards = cardActions(id) { u -> liveUrl = u.orEmpty() },
                                    openBrowser = if (hasBrowser) ({ liveUrl = "" }) else null,
                                    openPreview = { pv -> preview = pv },
                                    // The Previews list's dev servers (not in the demo).
                                    previewApi = pairing?.takeUnless { it.isDemo }?.let { Api(it) },
                                    // With room beside the chat a page the agent opens shows there at once; else a banner offers it.
                                    previewBeside = split != null,
                                    me = me?.person,
                                    botSheet = { close ->
                                        androidx.compose.runtime.LaunchedEffect(id) { store.loadBots() }
                                        tasks.firstOrNull { it.id == id }?.let { t ->
                                            dev.taskdesk.mobile.ui.BotSheet(t, bots.firstOrNull { it.id == id }, offline,
                                                run = { name, body, done -> store.botAction(id, name, body, done) }, onDismiss = close,
                                                // The demo has people for its Bots (Demo.kt), so their sheets show the shared rows too.
                                                bots = bots, shared = me?.multiplayer == true || (pairing?.isDemo == true && people.isNotEmpty()), me = me?.person, people = people,
                                                flash = { text -> store.toast.value = Store.Toast(text) })
                                        }
                                    },
                                    nameOf = { pid -> PeopleRules.name(pid, people) },
                                    owner = tasks.firstOrNull { it.id == id }?.let { PeopleRules.teammate(it, Viewer.of(me), people) },
                                    onAccounts = { login -> accountSwitch = (if (login) "login" else "limit") + ":" + id },
                                    actions = TaskActions(
                                        later = { store.remind(id, it) },
                                        archive = { store.archive(id) },
                                        unarchive = { store.unarchive(id) },
                                        stop = { store.stop(id) },
                                        resume = { store.resume(id) },
                                        rename = { store.rename(id, it) },
                                        model = { prov, m -> store.setModel(id, prov, m) },
                                        traits = { t -> store.setTraits(id, t) },
                                        routeMode = { m -> store.setRouteMode(id, m) },
                                        pin = { on -> tasks.firstOrNull { it.id == id }?.let { store.setPin(it, on) } },
                                        continueOn = { offer, done -> store.continueOn(id, offer, done) },
                                        personRouteMode = personal.routeMode ?: "balanced",
                                        loadLinear = store::linearIssues,
                                        loadLimitOffers = store::limitOffers,
                                        loadModels = store::loadModels,
                                        reportBug = { store.askBugReport(id) },
                                        exportMarkdown = { store.exportMarkdown(id) },
                                        priority = { on, minutes -> store.setPriority(id, on, minutes) },
                                        startNow = { store.startNow(id) },
                                        act = { name, body, done -> store.act(id, name, body, done) },
                                        loadPlaces = store::loadPlaces,
                                    ),
                                    places = places,
                                    developer = personal.developer,
                                    bot = bots.firstOrNull { it.id == id && it.channel == null },
                                    reply = ReplyActions(
                                        send = { text, askId, files, voice, failed -> store.reply(text, askId, files, voice, failed) },
                                        dictate = store::dictate,
                                    ),
                                    offline = offline,
                                    voiceOn = voiceOn,
                                    models = models,
                                    modelsLoaded = modelsLoaded,
                                    providers = providers,
                                    favorites = favorites,
                                    onToggleFavorite = store::toggleFavorite,
                                    onBack = { store.open(null) },
                                    wide = if (frame) dev.taskdesk.mobile.ui.WideToggle(listHidden) { listHidden = !listHidden } else null,
                                    replyFocus = replyFocus,
                                    keyLater = keyLater,
                                    keyPick = keyPick,
                                    setupAction = pairing?.takeUnless { it.isDemo }?.let { pr -> { SetupChecklistButton(Api(pr), id) } },
                                    approvals = {
                                        val mine = store.vault.pending(vaultPage).filter { it.taskId == id }
                                        val busy by store.vault.busy.collectAsState()
                                        dev.taskdesk.mobile.ui.ApprovalsCard(mine, onShow = store.vault::show,
                                            denyFromCard = store.vault::deny, busy = busy)
                                    },
                                )
                            }
                            val pv = preview
                            if (split != null && pv != null && pairing != null) {
                                dev.taskdesk.mobile.ui.BesideLayout(split, chat) {
                                    // key: another page starts its own WebView.
                                    androidx.compose.runtime.key(pv.url, pv.at) {
                                        dev.taskdesk.mobile.ui.PreviewScreen(pv, pairing!!.takeUnless { it.isDemo }?.let { Api(it) }, pairing!!.isDemo, beside = true, taskId = id) { preview = null }
                                    }
                                }
                            } else chat()
                        }
                        // A project's page (read only): its chats open like the list's, New task starts one in it.
                        projectPage != null && pairing != null && (!frame || tab == Store.Tab.TASKS) && projectsInfo?.projects?.any { it.id == projectPage } == true -> {
                            val pid = projectPage!!
                            BackHandler { projectPage = null }
                            val api = Api(pairing!!)
                            dev.taskdesk.mobile.ui.ProjectScreen(
                                projectsInfo!!.projects.first { it.id == pid },
                                load = { api.projectTasks(pid) },
                                offline = offline,
                                person = Viewer.of(me).person ?: "",
                                onBack = { projectPage = null },
                                onOpen = { t -> store.openLoaded(t) },
                                onNew = { store.loadNewTask(pid); newTaskProject = pid; newTask = true },
                            )
                        }
                        else -> Scaffold(
                            containerColor = LocalPalette.current.bg,
                            bottomBar = {
                                // A wide window has the rail instead (WideFrame).
                                if (!frame) NavigationBar(containerColor = LocalPalette.current.bg) {
                                    navTabs.forEach { t -> NavigationBarItem(selected = t.selected, onClick = t.go, icon = { t.Icon() }, label = { Text(t.label) }) }
                                }
                            },
                        ) { pad ->
                            Box(Modifier.padding(bottom = pad.calculateBottomPadding()).consumeWindowInsets(androidx.compose.foundation.layout.PaddingValues(bottom = pad.calculateBottomPadding()))
                                .readablePage(frame && tab in setOf(Store.Tab.BOTS, Store.Tab.TODOS, Store.Tab.SETTINGS))) {
                                when (if (tab == Store.Tab.TODOS && issues != null) Store.Tab.ISSUES else tab) {
                                    // Wide: the list is in its column; the right one waits for a task.
                                    Store.Tab.TASKS -> if (frame) dev.taskdesk.mobile.ui.NoTaskOpen() else taskList()
                                    Store.Tab.INBOX -> if (showInbox) androidx.compose.runtime.key(pairing) {
                                        dev.taskdesk.mobile.ui.InboxScreen(remember(pairing) { Api(pairing!!) }, store.inboxChannels, offline) { id ->
                                            store.setTab(Store.Tab.TASKS)
                                            store.open(id)
                                        }
                                    }
                                    Store.Tab.TODOS -> TodosScreen(
                                        TodoRules.entries(todos.todos, tasks, me?.person), todos.groups, offline, error,
                                        TodoActions(
                                            save = { tid, text, notes, group, due, remind -> if (tid == null) store.addTodo(text, notes, group, due, remind) else store.editTodo(tid, text, notes, group, due, remind) },
                                            tick = { e -> if (e.ownId != null) store.setTodoDone(e.ownId, true) else if (e.taskId != null && e.index != null) store.action(e.taskId, "todo", mapOf("index" to e.index, "done" to true)) },
                                            delete = store::deleteTodo,
                                            openTask = { tid -> store.setTab(Store.Tab.TASKS); store.open(tid) },
                                            untick = { d -> if (d.ownId != null) store.setTodoDone(d.ownId, false) else if (d.taskId != null && d.index != null) store.action(d.taskId, "todo", mapOf("index" to d.index, "done" to false)) },
                                            addGroup = store::addTodoGroup,
                                            editGroup = { g, name, color -> store.editTodoGroup(g, name, color) },
                                            removeGroup = { store.deleteTodoGroup(it) },
                                            handOff = store::todoToAgent,
                                        ),
                                        agentStatus = { id -> tasks.firstOrNull { it.id == id }?.status },
                                        handing = handingTodo,
                                        done = { f -> TodoRules.done(todos.todos, tasks, me?.person, f) },
                                        loading = !todosLoaded,
                                    )
                                    Store.Tab.ISSUES -> {
                                        val list = issues
                                        if (list != null) {
                                            dev.taskdesk.mobile.ui.IssuesScreen(
                                                list, tasks, issueView, offline, personal.todoSimple,
                                                dev.taskdesk.mobile.ui.IssueActions(
                                                    view = store::setIssueView,
                                                    edit = { i, f -> store.editIssue(i, f) },
                                                    done = store::issueDone,
                                                    add = store::addIssue,
                                                    delete = store::deleteIssue,
                                                    newGroup = store::newIssueGroup,
                                                    changeTag = store::changeTag,
                                                    openTask = { tid -> store.setTab(Store.Tab.TASKS); store.open(tid) },
                                                    refresh = store::loadIssues,
                                                    setStyle = store::setTodoStyle,
                                                    handOff = store::issueToAgent,
                                                ),
                                                handing = handingTodo,
                                                doneMs = personal.doneWindowMs,
                                            )
                                        }
                                    }
                                    Store.Tab.BOTS -> dev.taskdesk.mobile.ui.BotsScreen(
                                        bots, pairing = pairing!!, person = me?.person,
                                        // Ended Bots: the archived Bots (the task list always carries Bots), newest first.
                                        ended = tasks.filter { it.bot != null && it.status == "archived" }.sortedByDescending { it.archivedTime },
                                        loaded = loaded, offline = offline, refreshing = refreshing,
                                        onRefresh = { store.pullRefresh(); store.loadBots() },
                                        onOpen = { tid -> store.open(tid) },
                                    )
                                    Store.Tab.SETTINGS -> SettingsScreen(
                                        me, autoNext, accounts, providers, pairing!!.baseUrl, offline, usageRefreshing,
                                        SettingsActions(
                                            autoNext = store::setAutoNext,
                                            workingChip = store::setWorkingChip,
                                            voice = store::setVoice,
                                            setChatSteps = store::setChatSteps,
                                            refreshUsage = { store.loadUsage(refresh = true) },
                                            unpair = store::unpair,
                                            reportBug = { store.askBugReport(null) },
                                            bugOffers = store::setBugOffers,
                                            openTask = store::openNew,
                                            passwords = if (pairing?.isDemo == true) null else ({ subpage.value = "vault" }),
                                            usageReport = { usageReport = true },
                                            addAccount = if (pairing?.isDemo != true && me?.let { it.addsAccounts ?: it.multiplayer } == true) ({ addAccount = true }) else null,
                                            devices = { subpage.value = "devices" },
                                            loadUsage = { store.loadUsage() },
                                            // Always: the connectors that ask you are there on a single computer too.
                                            connectors = { subpage.value = "connectors" },
                                            brokenLogins = brokenLogins,
                                            switchAccount = if (accounts.isNotEmpty()) ({ accountSwitch = "settings" }) else null,
                                            computer = if (pairing?.isDemo != true && (macPage?.side == "server" && macPage?.paired != null || vaultPage?.mac != null)) ({ subpage.value = "mac" }) else null,
                                            askUpdate = if (pairing?.isDemo == true) null else ({ b -> Api(pairing!!).askServerUpdate(b) }),
                                            tour = { tourReplay = true; tour = true },
                                            loadServer = if (pairing?.isDemo == true) null else ({ dev.taskdesk.mobile.ui.loadServer(Api(pairing!!), dev.taskdesk.mobile.ui.appBuild(this@MainActivity), dev.taskdesk.mobile.ui.appVersionName(this@MainActivity)) }),
                                            loadCare = if (pairing?.isDemo == true) null else ({ Api(pairing!!).care() }),
                                            setCare = if (pairing?.isDemo == true) null else ({ body -> Api(pairing!!).setCare(body) }),
                                            openUrl = { url -> LinkOpening.open(this@MainActivity, url) },
                                            saveName = { n -> store.saveName(n) },
                                            namesInAppLanguage = store::setNamesInAppLanguage,
                                            // What Settings reads or saves applies to the list at once (Store.applyPersonal).
                                            loadPersonal = { Api(pairing!!).personal().also(store::applyPersonal) },
                                            savePersonal = { k, v -> Api(pairing!!).savePersonal(k, v).also(store::applyPersonal) },
                                            developer = personal.developer,
                                            folders = { Api(pairing!!).folders() },
                                            loadPicture = { Api(pairing!!).profilePicture() },
                                            savePicture = { b -> Api(pairing!!).setProfilePicture(b) },
                                            loadSpeech = { Api(pairing!!).speech() },
                                            saveSpeech = { b -> Api(pairing!!).saveSpeech(b) },
                                            // The web's test (POST /api/speech/test); a server before it: the same path as the mic in the
                                            // reply box, speech to text, then Taskdesk's clean-up, timed here.
                                            testDictation = { wav ->
                                                val api = Api(pairing!!)
                                                try {
                                                    api.speechTest(wav)
                                                } catch (e: dev.taskdesk.mobile.api.ApiException) {
                                                    if (e.code != 403 && e.code != 404) throw e
                                                    val started = System.currentTimeMillis()
                                                    val raw = api.dictate(wav)
                                                    val ms = (System.currentTimeMillis() - started).toDouble()
                                                    val t = System.currentTimeMillis()
                                                    val text = if (raw.isBlank()) raw else runCatching { api.cleanup(raw) }.getOrNull()?.ifBlank { null } ?: raw
                                                    dev.taskdesk.mobile.api.SpeechTestResult(raw = raw, text = text, ms = ms, cleanupMs = (System.currentTimeMillis() - t).toDouble())
                                                }
                                            },
                                            loadSpeechStatus = if (pairing?.isDemo == true) null else ({ Api(pairing!!).speechStatus() }),
                                            useSpeechModel = if (pairing?.isDemo == true) null else ({ id -> Api(pairing!!).useSpeechModel(id) }),
                                            setSpeechKey = if (pairing?.isDemo == true) null else ({ p, v, u -> Api(pairing!!).setSpeechKey(p, v, u) }),
                                            call = if (pairing?.isDemo == true) null else ({ path, method, body -> Api(pairing!!).call(path, method, body, long = path.startsWith("/api/macbrowser") || path == "/api/chromebridge/install").also { if (path == "/api/settings/personal") store.applyPersonalText(it) } }),
                                            models = if (pairing?.isDemo == true) null else ({ Api(pairing!!).models() }),
                                            openBrowser = { liveUrl = "" },
                                            api = if (pairing?.isDemo == true) null else ({ Api(pairing!!) }),
                                        ),
                                        bugReports = bugReports,
                                        pairing = pairing,
                                        computerOnline = macPage?.online,
                                        usageLoaded = usageLoaded,
                                        inUse = inUse,
                                    )
                                }
                            }
                        }
                    }
                    if (pairing != null) dev.taskdesk.mobile.ui.ApprovalPopup(store.vault)
                    val editing = newTask || sharePick != null || bugSheet != null || addAccount || accountSwitch != null || addingServer
                    NotificationDestination(store, editing) { page ->
                        preview = null
                        liveUrl = null
                        usageReport = false
                        addAccount = false
                        accountSwitch = null
                        subpage.value = page?.takeIf { it == "vault" || it == "mac" }
                        newTask = false
                    }
                    // A priority task entered Needs you while its chat is not open: the banner at the top. Below it, a voice
                    // recording whose box no screen shows (another task, the list, New task closed): it goes on until the
                    // person ends it (Recordings).
                    androidx.compose.foundation.layout.Column(Modifier.align(Alignment.TopCenter).fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
                        val banner = headsUp?.takeIf { pairing != null && liveUrl == null }
                        if (banner != null) {
                            dev.taskdesk.mobile.ui.PriorityBanner(
                                banner,
                                onOpen = { store.notificationTap.value = Store.NotificationTap(null, banner.id) },
                                onLater = store::laterHeadsUp,
                                peek = dev.taskdesk.mobile.ui.PeekActions(store::openAskOf) { text, askId -> store.quickAnswer(banner, text, askId) },
                                offline = offline,
                            )
                        }
                        if (pairing != null) dev.taskdesk.mobile.ui.RecordingPill(
                            title = { box -> if (box == RecordOwner.NEW_TASK) tr("New chat") else tasks.firstOrNull { it.id == box }?.title?.ifBlank { null } ?: tr("Reply") },
                            modifier = if (banner == null) Modifier.statusBarsPadding() else Modifier,
                            onOpen = { box ->
                                subpage.value = null; usageReport = false; liveUrl = null
                                store.setTab(Store.Tab.TASKS)
                                if (box == RecordOwner.NEW_TASK) { if (!newTask) store.loadNewTask(); newTask = true } else { newTask = false; store.open(box) }
                            },
                            send = { box, wav -> VoiceOutbox.send(this@MainActivity, box, wav, "") },
                        )
                    }
                    // The shortcut hint after a tap on a main action with a keyboard connected (PhoneKeys.kt).
                    dev.taskdesk.mobile.ui.KeyHintPill(Modifier.align(Alignment.BottomCenter))
                    val activeToast = toast
                    if (activeToast != null) {
                        ToastBar(activeToast, Modifier.align(Alignment.BottomCenter), onNext = { n -> store.toast.value = null; store.open(n) }, onDone = { if (store.toast.value === activeToast) store.toast.value = null })
                    }
                }
                }
                }
            }
        }
    }

    // A passkey belongs to the site's origin. The browser handles the Custom Tab, and only the
    // activity launched for this request can be dismissed. No permission to control other tabs.
    private val approvalRequest = 7134
    private var approvalWatch: kotlinx.coroutines.Job? = null

    @Suppress("DEPRECATION")
    private fun openApproval(taskId: String, card: dev.taskdesk.mobile.api.ChatEvent) {
        val approval = card.approval ?: return
        if (approval.gone() || Uri.parse(approval.url).scheme != "https") return
        val paired = store.pairing.value ?: return
        val page = Intent(Intent.ACTION_VIEW, Uri.parse(approval.url))
            .putExtras(Bundle().apply { putBinder("android.support.customtabs.extra.SESSION", null) })
        try {
            startActivityForResult(page, approvalRequest)
        } catch (_: android.content.ActivityNotFoundException) {
            Toast.makeText(this, tr("Could not open the link."), Toast.LENGTH_LONG).show()
            return
        }
        approvalWatch?.cancel()
        approvalWatch = lifecycleScope.launch {
            val api = Api(paired)
            // MainActivity stops its list poll under the tab. Read only this chat until the card
            // closes or the person leaves the page. A lost connection never counts as approval.
            while (store.pairing.value == paired) {
                delay(3000)
                val updated = runCatching { api.events(taskId) }.getOrNull()
                    ?.firstOrNull { it.id == card.id && it.approval?.url == approval.url }
                if (approval.gone() || updated?.answered == true || updated?.closed != null ||
                    updated?.approval?.done != null || updated?.approval?.gone() == true) {
                    finishActivity(approvalRequest)
                    break
                }
            }
        }
    }

    @Deprecated("Only the Custom Tab uses the legacy request id to call finishActivity")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        @Suppress("DEPRECATION")
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == approvalRequest) approvalWatch?.cancel()
    }

    private fun cardActions(id: String, openBrowser: (String?) -> Unit) = CardActions(
        pick = { card, indices ->
            store.pick(card, indices) {
                store.open(null)
                store.setTab(Store.Tab.SETTINGS)
                dev.taskdesk.mobile.ui.SettingsNav.page = "home-ip"
            }
        },
        openApproval = { card -> openApproval(id, card) },
        explain = { cardId, i, text -> store.explain(cardId, i, text) },
        remindOption = { card, i -> store.remindFrom(id, mapOf("askId" to card.id, "option" to i)) },
        remindStep = { i -> store.remindFrom(id, mapOf("step" to i)) },
        run = store::runCommand,
        next = store::next,
        todo = store::todo,
        archive = { store.archive(id) },
        openUrl = { url -> LinkOpening.open(this, url) },
        openBrowser = openBrowser,
        answer = store::answer,
        stackPick = { st, c, k, note, skip, failed -> store.stackPick(id, st, c, k, note, skip, failed) },
        stackUndo = { st, c -> store.stackUndo(id, st, c) },
        stackAsk = { st, c, text, i, done -> store.stackAsk(id, st, c, text, i, done) },
        stackClose = { st -> store.stackClose(id, st) },
        tick = { card, on -> store.cardTick(id, card, on) },
    )

    /** Ctrl shortcuts reach the screen before any text field (Ctrl+Enter is the reply box's own, Composer.kt). A plain
     *  key (PhoneKeys: J, E, 1…) goes to the screen first: a text field takes it as typing, and only a key nobody took
     *  is ours. */
    override fun dispatchKeyEvent(event: android.view.KeyEvent): Boolean {
        val down = event.action == android.view.KeyEvent.ACTION_DOWN && event.repeatCount == 0
        val press = if (down) PhoneKeys.pressOf(event.keyCode, event.isCtrlPressed, event.isShiftPressed, event.isAltPressed, event.isMetaPressed) else null
        if (down) {
            val k = Shortcuts.of(event.keyCode, event.isCtrlPressed, event.isShiftPressed, event.isAltPressed, event.isMetaPressed)
            if (k != null && onShortcut?.invoke(k) == true) return true
            // ⌘ keys work in a text field too; Send (Ctrl+Enter) stays the reply box's own.
            val id = press?.takeIf { it.startsWith("⌘") }?.let { PhoneKeys.match(it, typing = true) }
            if (id != null && id != "reply.send" && onPhoneKey?.invoke(id, 0) == true) return true
        }
        if (super.dispatchKeyEvent(event)) return true
        val id = press?.takeIf { !it.startsWith("⌘") }?.let { PhoneKeys.match(it, typing = false) } ?: return false
        return onPhoneKey?.invoke(id, press.toIntOrNull() ?: 0) == true
    }

    /** Android's keyboard shortcuts list (Meta+/), like holding ⌘ on the iPad: the web's keys (PhoneKeys), then the app's own. */
    override fun onProvideKeyboardShortcuts(data: MutableList<android.view.KeyboardShortcutGroup>, menu: android.view.Menu?, deviceId: Int) {
        super.onProvideKeyboardShortcuts(data, menu, deviceId)
        val keys = PhoneKeys.all.flatMap { k ->
            k.keys.mapNotNull { press -> PhoneKeys.helperKey(press)?.let { (code, mods) -> android.view.KeyboardShortcutInfo(if (k.id == "cards.pick") tr(k.label) + " " + press else tr(k.label), code, mods) } }
        }
        data.add(android.view.KeyboardShortcutGroup("Taskdesk", keys + Shortcuts.listed.map { (label, key, mods) -> android.view.KeyboardShortcutInfo(label, key, mods) }))
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putString(EXTRA_SID, store.currentServer.value)
        outState.putString(EXTRA_OPEN, subpage.value)
        outState.putString(EXTRA_TASK, store.openTask.value)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handle(intent)
    }

    override fun onStart() {
        super.onStart()
        store.start()
    }

    override fun onResume() {
        super.onResume()
        dev.taskdesk.mobile.secure.Auth.attach(this)
    }

    override fun onPause() {
        super.onPause()
        dev.taskdesk.mobile.secure.Auth.detach(this)
    }

    override fun onDestroy() {
        // The link hook holds this activity: a new one (a turn, a fold) sets its own in onCreate.
        if (LinkOpening.net === netHook) LinkOpening.net = null
        super.onDestroy()
    }

    override fun onStop() {
        super.onStop()
        store.stop()
    }

    /** A pairing link from the camera, a tap on a notification (its task), or text and files shared from another app. */
    private fun handle(intent: Intent?) {
        when (intent?.action) {
            Intent.ACTION_SEND, Intent.ACTION_SEND_MULTIPLE -> {
                val text = listOfNotNull(intent.getStringExtra(Intent.EXTRA_SUBJECT), intent.getStringExtra(Intent.EXTRA_TEXT)).joinToString("\n")
                val uris: List<Uri> = if (intent.action == Intent.ACTION_SEND_MULTIPLE) {
                    @Suppress("DEPRECATION") intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM).orEmpty()
                } else {
                    @Suppress("DEPRECATION") listOfNotNull(intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM))
                }
                if (text.isNotBlank() || uris.isNotEmpty()) {
                    // The files' names now, while the share's read grant is surely there ("Share to…", chips, upload).
                    FileNames.remember(this, uris)
                    store.share(Store.Shared(text, uris))
                    if (store.pairing.value == null) Toast.makeText(this, tr("Connect this phone to your Taskdesk first."), Toast.LENGTH_LONG).show()
                }
                return
            }
        }
        val data = intent?.dataString
        // A pairing or invite link from outside (a web page, another app, a preview) never pairs by itself: "Connect to
        // this Taskdesk?" names the server first (like the iPhone), so a link cannot switch the phone to another server.
        if (data != null && (data.startsWith("taskdesk://pair") || data.startsWith("taskdesk://join"))) {
            if (Pairing.offer(data) != null) linkOffer.value = data
            else if (data.startsWith("taskdesk://pair")) Toast.makeText(this, tr("Not a Taskdesk connection link."), Toast.LENGTH_LONG).show()
            else {
                // Show the error in the pairing screen (or in-app ToastBar when already paired) instead of a system Toast,
                // which Android truncates after two lines (#1358).
                val msg = Pairing.joinLinkError(data)
                if (store.pairing.value == null) store.joinError.value = msg
                else store.toast.value = Store.Toast(msg)
            }
        }
        // `am start … --ez demo true --es open devices` (CI screenshots): the in-app demo, straight to Settings › Environments.
        if (intent?.getBooleanExtra("demo", false) == true && store.pairing.value == null) store.tryDemo()
        // A connector's sign-in page is done (server googlesignin.ts / oauthcallback: taskdesk://logins?connectorLogin=…&ok=1
        // or &error=…): bringing the app back closed the in-app tab; the Connectors page says how it went.
        // A share link (`taskdesk://netshare/<id>`, the older `taskdesk://share/<id>`): the page in the preview.
        // `taskdesk://share?id=…` (no id in the path) is the iPhone share extension's and not a share link.
        if (data != null && NetLinks.routeLink(data, NetLinks.NO_CTX) is NetLinks.Link.Share && !openNet(data)) {
            Toast.makeText(this, tr("Connect this phone to your Taskdesk first."), Toast.LENGTH_LONG).show()
        }
        if (data != null && data.startsWith("taskdesk://logins")) {
            val u = Uri.parse(data)
            store.loginReturn.value = Store.LoginReturn(u.getQueryParameter("connectorLogin") ?: tr("Connector"), u.getQueryParameter("ok") == "1", u.getQueryParameter("error"))
            subpage.value = "connectors"
            store.loadTeam()
        }
        val task = intent?.getStringExtra(EXTRA_TASK)?.takeIf { it.isNotBlank() }
        val page = intent?.getStringExtra(EXTRA_OPEN)
        val sid = intent?.getStringExtra(EXTRA_SID)
        if (sid != null && store.servers.value.none { it.id == sid }) return
        if (intent != null && (task != null || page == "vault" || page == "mac" || page == "todos")) {
            val action = intent.getStringExtra(EXTRA_ACTION)
            val typed = if (action == dev.taskdesk.mobile.push.NotificationActions.REPLY)
                androidx.core.app.RemoteInput.getResultsFromIntent(intent)?.getCharSequence(dev.taskdesk.mobile.push.NotificationActions.REPLY_TEXT)?.toString()?.trim() else null
            store.notificationTap.value = Store.NotificationTap(
                sid, task, page, grant = intent.getStringExtra(EXTRA_GRANT), action = action,
                ask = intent.getStringExtra(dev.taskdesk.mobile.push.NotificationActions.ASK),
                answer = intent.getStringExtra(dev.taskdesk.mobile.push.NotificationActions.TEXT), reply = typed,
            )
            return
        }
        if (sid != null && !store.switchServer(sid)) return
        when (page) {
            // An agent's text for the clipboard (push.ts `notifyClipboard`): Copy, or a tap on the notification.
            "clipboard" -> intent?.getStringExtra(EXTRA_CLIP)?.let { store.copyClip(it) }
            // Settings › Connectors (with Connect a service), e.g. for screenshots: `am start … --es open connectors`.
            "connectors" -> { store.setTab(Store.Tab.SETTINGS); subpage.value = "connectors" }
            // Settings › Environments (the map; for screenshots too). The old pages Network, Updates and system and the
            // phone app's page land here too (their blocks are on Environments now).
            "devices", "places", "network", "general", "server", "phone" -> { store.setTab(Store.Tab.SETTINGS); subpage.value = "devices" }
            // Any other page of Settings by its spec id (an old one opens where its rows are now, SettingsTree.moved).
            else -> page?.takeIf { id -> id == SettingsTree.profile.id || SettingsTree.pages.containsKey(SettingsTree.moved[id] ?: id) }?.let { id ->
                store.setTab(Store.Tab.SETTINGS); dev.taskdesk.mobile.ui.SettingsNav.page = id
            }
        }
    }

    /**
     * A link of the server (NetLinks.kt) opens in the app: a share link or a task's files in the preview, a page on
     * another port of the server (Taskdesk network) in the preview, which shares the port first; any other page of the
     * server says where it opens. False for any other link (it opens as before) and without a real pairing.
     */
    private fun openNet(url: String): Boolean {
        val p = store.pairing.value ?: return false
        if (p.isDemo) return false
        when (val r = NetLinks.routeLink(url, NetLinks.ctxOf(p))) {
            is NetLinks.Link.Share -> netPreview.value = dev.taskdesk.mobile.api.TaskItem.PreviewRef(NetLinks.shareLink(r.id, r.path), at = System.currentTimeMillis().toDouble())
            is NetLinks.Link.LocalBrowser -> netPreview.value = dev.taskdesk.mobile.api.TaskItem.PreviewRef(r.path, at = System.currentTimeMillis().toDouble())
            is NetLinks.Link.Port -> netPreview.value = dev.taskdesk.mobile.api.TaskItem.PreviewRef(url.trim(), at = System.currentTimeMillis().toDouble())
            is NetLinks.Link.Server -> store.toast.value = Store.Toast(tr(NetLinks.SERVER_NOTE))
            NetLinks.Link.Web -> return false
        }
        return true
    }

    private fun askForNotifications() {
        if (!TaskdeskApp.pushBuilt || Build.VERSION.SDK_INT < 33) return
        if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
        }
    }
}

/** A tab of the bottom bar (narrow) or the rail (wide); `badge`: the count of tasks that need me. */
private class NavTab(val label: String, val icon: ImageVector, val selected: Boolean, val badge: Int = 0, val alert: Boolean = false, val go: () -> Unit) {
    @Composable fun Icon() = BadgedBox(badge = { if (alert) Badge { Text("!") } else if (badge > 0) Badge { Text("$badge") } }) { Icon(icon, null) }
}

/** Keep the editor in place while the person decides. Only a successful visit can dismiss it. */
@Composable
private fun NotificationDestination(store: Store, editing: Boolean, onOpen: (String?) -> Unit) {
    val pending by store.notificationTap.collectAsState()
    val tap = pending ?: return
    fun cancel() { store.notificationTap.compareAndSet(tap, null) }
    fun visit() { if (store.openNotification(tap)) onOpen(tap.page) }
    if (editing) {
        androidx.compose.material3.AlertDialog(
            onDismissRequest = ::cancel,
            title = { Text(tr("Open notification?")) },
            text = { Text(tr("You may lose unsaved changes if you leave this screen.")) },
            confirmButton = { TextButton(onClick = ::visit) { Text(tr("Open")) } },
            dismissButton = { TextButton(onClick = ::cancel) { Text(tr("Cancel")) } },
        )
    } else LaunchedEffect(tap) { visit() }
}

/** What just happened, for 6 s, with Undo (where the action has one) and Next task (the oldest in Needs you). */
@Composable
private fun ToastBar(t: Store.Toast, modifier: Modifier, onNext: (String) -> Unit, onDone: () -> Unit) {
    val p = LocalPalette.current
    LaunchedEffect(t.at) { delay(6_000); onDone() }
    Row(
        modifier.navigationBarsPadding().padding(start = 16.dp, end = 16.dp, bottom = 84.dp).fillMaxWidth()
            .heightIn(min = 52.dp).background(p.ink, RoundedCornerShape(12.dp)).padding(start = 16.dp, end = 4.dp, top = 4.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(t.text, color = p.onInk, modifier = Modifier.weight(1f))
        val undo = t.undo
        if (undo != null) {
            val ctx = androidx.compose.ui.platform.LocalContext.current
            TextButton(onClick = { KeyHints.tapped(ctx, "undo"); undo(); onDone() }) { Text(tr("Undo"), color = p.onInk) }
        }
        val next = t.next
        if (next != null) {
            TextButton(onClick = { onNext(next) }) { Text(tr("Next chat"), color = p.onInk) }
        }
    }
}

@Composable
private fun PairOfferDialog(link: String?, onDismiss: () -> Unit, onConnect: (String) -> Unit) {
    if (link == null) return
    androidx.compose.material3.AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(tr("Connect to this Taskdesk?")) },
        text = { Text(tr("Taskdesk at {address}. Connect only to your own Taskdesk or your team's server.", "address" to (Pairing.offer(link) ?: ""))) },
        confirmButton = { TextButton(onClick = { onConnect(link) }) { Text(tr("Connect")) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text(tr("Cancel")) } },
    )
}

@Composable
private fun NotStartedDialog(info: Store.NotStarted?, onDismiss: () -> Unit, onOpenNew: () -> Unit) {
    if (info == null) return
    androidx.compose.material3.AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(tr("Not started")) },
        text = { Text(info.why) },
        confirmButton = { TextButton(onClick = onOpenNew) { Text(tr("Open New chat")) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text(tr("Later")) } },
    )
}
