package dev.taskdesk.mobile.ui

import dev.taskdesk.mobile.tr
import android.text.format.DateUtils
import androidx.compose.foundation.layout.offset
import kotlinx.coroutines.delay
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.withFrameNanos
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.StartOffset
import androidx.compose.foundation.background
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.combinedClickable
import androidx.compose.material3.SwipeToDismissBox
import androidx.compose.material3.SwipeToDismissBoxValue
import androidx.compose.material3.rememberSwipeToDismissBoxState
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.sp
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.foundation.layout.imePadding
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.Pins
import dev.taskdesk.mobile.Unread
import dev.taskdesk.mobile.Priority
import dev.taskdesk.mobile.RowStatus
import dev.taskdesk.mobile.Segment
import dev.taskdesk.mobile.TeamRule
import dev.taskdesk.mobile.View
import dev.taskdesk.mobile.ViewRule
import dev.taskdesk.mobile.Viewer
import dev.taskdesk.mobile.Who
import dev.taskdesk.mobile.api.BotStats
import dev.taskdesk.mobile.api.TaskItem

/** What a segment lists, newest on top; Active has Needs you first, then Working (the iPhone's order). Priority tasks
 *  are pinned above the rest, in the same order among themselves (Priority.first). `smartOrder` (Sort by urgency):
 *  Needs you in the server's rank order first (web App.tsx `rankFirst`). `botsOn` (Show Bots and the server's flag): an
 *  idle Bot lives in the Bots section; off, it lists in Flows like any task (web view.ts botAway). */
fun listFor(
    tasks: List<TaskItem>, segment: Segment, now: Double = System.currentTimeMillis().toDouble(), workingChip: Boolean = false,
    smartOrder: Boolean = false, botsOn: Boolean = true, viewer: Viewer = Viewer.SINGLE,
): List<Pair<View, TaskItem>> =
    tasks.map { TeamRule.viewFor(it, viewer, now) to it }
        // A Bot idle between wake-ups shows only in the Bots section (docs/bots.md), not in Flows.
        .filter { (v, t) -> Segment.of(v, workingChip) == segment && !ViewRule.botAway(t, now, botsOn) }
        .sortedWith(compareBy<Pair<View, TaskItem>> { if (it.first == View.INPUT) 0 else 1 }
            .thenByDescending { if (segment == Segment.ARCHIVE) it.second.archivedTime else it.second.listTime })
        .let { rows ->
            if (!smartOrder) rows
            else rows.partition { it.first == View.INPUT }.let { (input, rest) -> dev.taskdesk.mobile.PersonalPrefs.rankFirst(input) { it.second.rank } + rest }
        }
        .let { Priority.first(it, { p -> p.second }, now) }

/** One part of Active under its head: "Needs you · n" or "Working · n" (the iPhone's nowRows). */
data class ListSection(val head: String?, val rows: List<Pair<View, TaskItem>>)

/**
 * Active: what needs me on top, what works below it, each under a small head. With nothing working it is the plain
 * Needs you list without a head; every other segment is one list without a head. Pure, tested.
 */
fun sectionsOf(rows: List<Pair<View, TaskItem>>, segment: Segment): List<ListSection> {
    if (segment != Segment.ACTIVE) return listOf(ListSection(null, rows))
    val needs = rows.filter { it.first != View.WORKING }
    val working = rows.filter { it.first == View.WORKING }
    if (working.isEmpty()) return listOf(ListSection(null, needs))
    // i18n-ignore: English heads (tested); sectionHead translates them where they show
    return listOf(ListSection("Needs you · ${needs.size}", needs), ListSection("Working · ${working.size}", working))
}

/**
 * The sections with my Pinned group on top (web/pins.ts, Pins.kt): every task I pinned, whatever its list, then the
 * segment's other rows as sectionsOf sorts them ("Tasks · n" where they had no head). Archive shows as it is. Pure, tested.
 */
fun sectionsWithPins(rows: List<Pair<View, TaskItem>>, all: List<TaskItem>, segment: Segment, who: String): List<ListSection> {
    // Handovers offered to me (web/takeover.ts withOffers): their own group on top of every list but Archive, above the pins.
    val offers = if (segment == Segment.ARCHIVE) emptyList() else all.filter { dev.taskdesk.mobile.Cards.offeredToMe(it.ownerOffer, it.status, who.ifEmpty { null }) }
    if (offers.isNotEmpty()) {
        val ids = offers.map { it.id }.toSet()
        val rest = sectionsWithPins(rows.filter { it.second.id !in ids }, all.filter { it.id !in ids }, segment, who)
            .filter { it.head != null || it.rows.isNotEmpty() }
            .map { if (it.head == null) it.copy(head = "Chats · ${it.rows.size}") else it }
        // i18n-ignore: English heads (tested); sectionHead translates them where they show
        return listOf(ListSection("$OFFER_HEAD · ${offers.size}", offers.map { ViewRule.viewOf(it) to it })) + rest
    }
    val pins = if (segment == Segment.ARCHIVE) emptyList() else Pins.group(all, who)
    if (pins.isEmpty()) return sectionsOf(rows, segment)
    val ids = pins.map { it.id }.toSet()
    val rest = sectionsOf(rows.filter { it.second.id !in ids }, segment)
        .filter { it.head != null || it.rows.isNotEmpty() }
        .map { if (it.head == null) it.copy(head = "Chats · ${it.rows.size}") else it }
    // i18n-ignore: English heads (tested); sectionHead translates them where they show
    return listOf(ListSection("Pinned · ${pins.size}", pins.map { ViewRule.viewOf(it) to it })) + rest
}

/** The head of the handovers offered to me (English, translated by sectionHead). */
const val OFFER_HEAD = "Waiting for you to take over"

/** What a row's swipes and long-press menu do (the iPhone's swipe actions): the trailing one, the leading one. Pure, tested. */
data class RowActions(val trailing: Pair<String, String>?, val leading: Pair<String, String>?)

fun rowActionsOf(t: TaskItem, now: Double = System.currentTimeMillis().toDouble()): RowActions = RowActions(
    trailing = if (t.status == "archived") "unarchive" to "Unarchive" else "archive" to (if (t.hasWorkflow) "To Scheduled" else "Archive"),
    leading = when {
        (t.remindAt ?: 0.0) > now -> "unremind" to "Unremind"
        t.status != "archived" -> "remind" to "Remind 1h"
        else -> null
    },
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TaskListScreen(
    tasks: List<TaskItem>,
    loaded: Boolean,
    error: String?,
    segment: Segment,
    onSegment: (Segment) -> Unit,
    onOpen: (String) -> Unit,
    onNew: () -> Unit,
    workingChip: Boolean = false,
    offline: Boolean = false,
    bots: List<BotStats> = emptyList(),
    viewer: Viewer = Viewer.SINGLE,
    who: Who = Who.MINE,
    onWho: (Who) -> Unit = {},
    /** The Mine / Everyone switch shows (a shared server, Only my tasks off; PersonalPrefs.whoShown). */
    whoShown: Boolean = viewer.shared,
    /** Sort by urgency (the person's `smartOrder`): Needs you by the server's rank. */
    smartOrder: Boolean = false,
    /** Bots for the person (Show Bots and the server's flag): off, no Bots section and idle Bots list in Flows. */
    botsOn: Boolean = true,
    /** Rows a swipe just took out (Store.hidden). */
    hidden: Set<String> = emptySet(),
    /** The first read since the app came to the front is not through yet: "Updating…". */
    updating: Boolean = false,
    refreshing: Boolean = false,
    onRefresh: () -> Unit = {},
    /** A row's swipe or menu: (task, "archive" | "unarchive" | "remind" | "unremind"); null: no swipes. */
    onRowAction: ((TaskItem, String) -> Unit)? = null,
    /** Shared server: the people (GET /api/people), for the owner of a teammate's task on its row. */
    people: Map<String, dev.taskdesk.mobile.api.PersonItem> = emptyMap(),
    /** Pin or unpin a task for me (a row's long press; anyone who can read it may). */
    onPin: ((TaskItem, Boolean) -> Unit)? = null,
    /** Mark a task read or unread for me (a row's long press). */
    onSeen: ((TaskItem, Boolean) -> Unit)? = null,
    /** The archive comes in pages (Store.loadArchive): more wait, and how to load the next one. */
    archiveMore: Boolean = false,
    archiveLoading: Boolean = false,
    archiveTotal: Int? = null,
    archiveMine: Int? = null,
    onArchiveMore: () -> Unit = {},
    /** "Share to…" (SharePickerScreen.kt): the list picks where a share goes. A row or a Bot is the pick (`onOpen`),
     *  New task sits on top, a search filters the rows; no swipes, no menus. */
    pick: ListPick? = null,
    /** Transition banner (ServerInfo.tailscaleNotice): the pairing is over Tailscale; null: none. Remove with the
     *  Tailscale code (TAS-298). */
    tailscaleNotice: String? = null,
    /** Two saved servers or more: the current one's name under the title, a tap lists them to switch (or add one). */
    servers: ServerChoice? = null,
    /** The person's projects (Projects.kt): while they sort by projects, the rows go under a heading per project. */
    projects: dev.taskdesk.mobile.ProjectsInfo? = null,
    /** Folded project headings (this device) and a tap on one. */
    foldedProjects: Set<String> = emptySet(),
    onFoldProject: (String) -> Unit = {},
    /** A project heading's menu: its page, and New task in it. */
    onOpenProject: ((String) -> Unit)? = null,
    onNewInProject: ((String) -> Unit)? = null,
    /** The filter menu's Sort into: one list ("list") or by projects ("folders"), the person's own setting. */
    onSort: (String) -> Unit = {},
    /** The server browser's live view (the globe in the top bar); null: this server has none for me. */
    onBrowser: (() -> Unit)? = null,
    /** Settings › App › Sidebar: whether the Later and Scheduled tiles show under Chats on this device. */
    showLater: Boolean = true,
    showScheduled: Boolean = true,
    /** Scheduled view: start a new chat with Repeat enabled. */
    onNewScheduled: (() -> Unit)? = null,
    /** Scheduled view: run-job / pause-job / resume-job / schedule-time / unschedule on a task. */
    onScheduleAction: ((String, String, Map<String, Any?>) -> Unit)? = null,
) {
    val p = LocalPalette.current
    var editSchedule by remember { mutableStateOf<Triple<String, String, String>?>(null) }
    var deleteSchedule by remember { mutableStateOf<Pair<String, String>?>(null) }
    fun scheduledRunNow(taskId: String, jobId: String) {
        onScheduleAction?.invoke(taskId, "run-job", mapOf("jobId" to jobId))
    }
    fun scheduledPause(taskId: String, jobId: String, paused: Boolean) {
        onScheduleAction?.invoke(taskId, if (paused) "resume-job" else "pause-job", mapOf("jobId" to jobId))
    }
    // Chats: Active (with the working chip, Needs you · Working as two segments); Later, Scheduled and Archived open
    // from the tiles under the list as pages of their own (`sub`), with a way back.
    val segments = if (workingChip) listOf(Segment.ACTIVE, Segment.WORKING) else emptyList()
    val sub = segment in SUB_VIEWS
    if (sub) androidx.activity.compose.BackHandler { onSegment(Segment.ACTIVE) }
    // Chats keeps its own scroll place while a tile page is open, so the way back lands where the person left it (at
    // the tiles); each tile page starts at its top (the iPhone's `backToTiles`).
    val chatsScroll = androidx.compose.runtime.saveable.rememberSaveable(saver = androidx.compose.foundation.lazy.LazyListState.Saver) {
        androidx.compose.foundation.lazy.LazyListState()
    }
    val subScroll = remember(segment) { androidx.compose.foundation.lazy.LazyListState() }
    // Shared server: Mine or Everyone (web/team.ts filterTasks); a teammate's tasks show only under Everyone.
    val shown = TeamRule.filter(tasks, who, viewer)
    val everyone = viewer.shared && who == Who.ALL
    var query by remember { mutableStateOf("") }
    val want = if (pick != null) dev.taskdesk.mobile.ShareTargets.words(query) else emptyList()
    Scaffold(
        containerColor = p.bg,
        floatingActionButton = {
            if (pick == null && !sub) androidx.compose.material3.ExtendedFloatingActionButton(onClick = onNew, containerColor = p.ink, contentColor = p.onInk,
                icon = { Icon(Icons.Filled.Add, null) }, text = { Text(tr("New chat"), fontWeight = FontWeight.SemiBold) })
        },
        topBar = {
            if (pick != null) TopAppBar(
                title = { Text(tr("Share to…"), fontWeight = FontWeight.SemiBold) },
                navigationIcon = {
                    if (sub) IconButton(onClick = { onSegment(Segment.ACTIVE) }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, tr("Back")) }
                    else IconButton(onClick = pick.onCancel) { Icon(Icons.Filled.Close, tr("Cancel")) }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = p.bg),
            ) else if (sub) TopAppBar(
                title = { Text(subTitle(segment), fontWeight = FontWeight.SemiBold) },
                navigationIcon = { IconButton(onClick = { onSegment(Segment.ACTIVE) }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, tr("Back")) } },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = p.bg),
            ) else TopAppBar(
                title = { if (servers != null) ServerSwitcher(servers) else Text(tr("Chats"), fontWeight = FontWeight.SemiBold) },
                actions = {
                    ListFilterMenu(who = who, onWho = onWho, whoShown = whoShown, projects = projects, onSort = onSort)
                    if (onBrowser != null) IconButton(onClick = onBrowser) { Icon(Glyphs.Globe, tr("Server browser"), tint = p.inkMuted) }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = p.bg),
            )
        },
    ) { pad ->
        Column(Modifier.padding(pad).fillMaxSize().then(if (pick != null) Modifier.imePadding() else Modifier)) {
            // "Share to…": what was shared, New task right on top, then the search; the list's own views below.
            if (pick != null) {
                pick.header()
                if (query.isBlank()) {
                    Row(
                        Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = onNew).padding(horizontal = 16.dp, vertical = 14.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(Icons.Filled.Add, null, tint = p.ink)
                        Spacer(Modifier.width(12.dp))
                        Text(tr("New chat"), fontWeight = FontWeight.SemiBold, color = p.ink)
                    }
                    HorizontalDivider(color = p.line)
                }
                SearchField(query, { query = it }, tr("Search chats"), Modifier.padding(horizontal = 16.dp, vertical = 4.dp))
            }
            val labels = segments.map { s ->
                val count = if (s == Segment.ACTIVE) shown.count { TeamRule.viewFor(it, viewer) == View.INPUT } else 0
                val label = Segment.label(s, workingChip)
                if (count > 0) "$label $count" else label
            }
            if (!sub && segments.isNotEmpty()) SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
                segments.forEachIndexed { i, s ->
                    SegmentedButton(
                        selected = segment == s,
                        onClick = { onSegment(s) },
                        shape = SegmentedButtonDefaults.itemShape(i, segments.size),
                        icon = {},
                    ) {
                        Text(labels[i], maxLines = 1, softWrap = false, style = MaterialTheme.typography.labelMedium)
                    }
                }
            }
            // The list itself has the switch in its filter menu (top right); "Share to…" keeps it here.
            if (whoShown && pick != null) SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 4.dp)) {
                Who.entries.forEachIndexed { i, w ->
                    SegmentedButton(selected = who == w, onClick = { onWho(w) }, shape = SegmentedButtonDefaults.itemShape(i, Who.entries.size), icon = {}) {
                        Text(w.label, maxLines = 1, style = MaterialTheme.typography.labelMedium)
                    }
                }
            }
            if (pick == null && tailscaleNotice != null) TailscaleNote(tailscaleNotice)
            // The first read after coming to the front (the iPhone's "Updating…"), else offline or the last error.
            if (updating && !offline && tasks.isNotEmpty()) ShimmerText(tr("Updating…"), Modifier.padding(horizontal = 16.dp, vertical = 4.dp), style = MaterialTheme.typography.labelMedium)
            else if (offline) Text(tr("Offline · view only"), color = p.inkFaint, style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp))
            else if (error != null) Text(error, color = p.danger, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp))
            val found = { t: TaskItem -> dev.taskdesk.mobile.ShareTargets.matches(t.title, t.cwd, want) }
            val rows = listFor(shown, segment, workingChip = workingChip, smartOrder = smartOrder, botsOn = botsOn, viewer = viewer).filter { it.second.id !in hidden && found(it.second) }
            val pinWho = viewer.person ?: ""
            val sections = sectionsWithPins(rows, shown.filter { it.id !in hidden && found(it) }, segment, pinWho)
            // Sorted by projects (web/projects.ts): Pinned stays on top, the other rows go under their project's heading.
            val byProject = pick == null && dev.taskdesk.mobile.Projects.showsProjects(projects)
            // Handovers offered to me and Pinned stay on top; the other rows go under their projects.
            val top = if (byProject) sections.filter { it.head?.startsWith(OFFER_HEAD) == true || it.head?.startsWith("Pinned") == true } else emptyList()
            val projectRows = if (byProject) sections.filter { s -> top.none { it === s } }.flatMap { it.rows } else emptyList()
            val projectSections = if (byProject) dev.taskdesk.mobile.Projects.projectSections(projectRows.map { it.second }, projects, foldedProjects,
                showEmpty = segment == Segment.ACTIVE && want.isEmpty()) else emptyList()
            val projectRowOf = projectRows.associateBy { it.second.id }
            // Only "Share to…" lists the Bots here (a Bot takes the share); the Chats list has them in the Bots tab.
            val botRows = if (pick != null && segment == Segment.ACTIVE && botsOn) bots.filter { dev.taskdesk.mobile.ShareTargets.matches(it.bot.name.ifBlank { it.title }, null, want) } else emptyList()
            val botFolds = rememberBotFolds()
            PullToRefreshBox(isRefreshing = refreshing, onRefresh = onRefresh, modifier = Modifier.fillMaxSize()) {
                LazyColumn(Modifier.fillMaxSize(), state = if (sub) subScroll else chatsScroll) {
                    fun androidx.compose.foundation.lazy.LazyListScope.rowItems(list: List<Pair<View, TaskItem>>) = items(list, key = { it.second.id }) { (v, t) ->
                        // Archive and remind are the owner's: a teammate's task has no swipes and no menu.
                        val own = pick == null && onRowAction != null && TeamRule.isMine(t, viewer) && !offline
                        val pin = if (pick != null || offline || t.status == "archived") null else onPin
                        val unread = Unread.isUnread(t, pinWho)
                        val seen = if (pick != null || offline || t.status == "archived") null else onSeen
                        SwipeRow(t, if (own) onRowAction else null, Pins.isPinned(t, pinWho), pin, unread, seen) { menu ->
                            val offerFrom = if (dev.taskdesk.mobile.Cards.offeredToMe(t.ownerOffer, t.status, viewer.person)) (t.ownerOffer?.from?.let { people[it]?.name ?: it } ?: "") else null
                            TaskRow(t, v, unread = unread, owner = if (offerFrom != null) null else dev.taskdesk.mobile.PeopleRules.rowOwner(t, viewer, people, everyone), offerFrom = offerFrom, query = query, onClick = { onOpen(t.id) }, onLongClick = menu)
                        }
                        HorizontalDivider(color = p.line, modifier = Modifier.padding(start = 16.dp))
                    }
                    // First load (no list from Taskdesk yet): shadow rows in the shape of task rows.
                    if (!loaded && rows.isEmpty()) items(6, key = { "skeleton-$it" }) { i ->
                        TaskRowSkeleton(i)
                        HorizontalDivider(color = p.line, modifier = Modifier.padding(start = 16.dp))
                    }
                    if (segment == Segment.FLOWS && pick == null && onNewScheduled != null) item(key = "new-scheduled") {
                        androidx.compose.material3.OutlinedButton(
                            onClick = onNewScheduled,
                            enabled = !offline,
                            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
                        ) {
                            Icon(Icons.Filled.Add, null, modifier = Modifier.size(18.dp))
                            Spacer(Modifier.width(8.dp))
                            Text(tr("New scheduled chat"))
                        }
                    }
                    // The Archive's first page still loads: its loading rows show below, not "Nothing archived."
                    val archiveWaits = segment == Segment.ARCHIVE && archiveMore && want.isEmpty()
                    if (loaded && !archiveWaits && sections.all { it.rows.isEmpty() } && botRows.isEmpty()) item(key = "empty") {
                        if (want.isNotEmpty()) SearchEmpty(query, tr("chats"), { query = "" })
                        else Box(Modifier.fillMaxWidth().padding(vertical = 64.dp), contentAlignment = Alignment.Center) {
                            Text(
                                when (segment) {
                                    Segment.ACTIVE -> if (everyone) tr("Nothing waits for anyone.") else tr("Nothing needs you.")
                                    Segment.WORKING -> tr("No agent at work.")
                                    Segment.LATER -> tr("No reminders.")
                                    Segment.ARCHIVE -> tr("Nothing archived.")
                                    Segment.FLOWS -> tr("No scheduled chats.")
                                },
                                color = p.inkFaint,
                            )
                        }
                    }
                    if (segment == Segment.FLOWS && pick == null) {
                        val flowTasks = sections.flatMap { it.rows }.map { it.second }.distinctBy { it.id }
                        flowTasks.forEach { t ->
                            val own = TeamRule.isMine(t, viewer) && !offline && onScheduleAction != null
                            val jobs = t.workflow?.jobs.orEmpty()
                            if (jobs.isEmpty()) {
                                item(key = "flow-task-${t.id}") {
                                    TaskRow(t, ViewRule.viewOf(t), unread = Unread.isUnread(t, pinWho), onClick = { onOpen(t.id) })
                                    HorizontalDivider(color = p.line, modifier = Modifier.padding(start = 16.dp))
                                }
                            } else {
                                jobs.forEachIndexed { idx, job ->
                                    val jobId = job.id
                                    item(key = "flow-${t.id}-${jobId ?: idx}") {
                                        val title = job.title ?: job.about ?: job.prompt ?: t.title
                                        val isRunning = t.busy || (t.status == "working" && !ViewRule.needsYou(t))
                                        Column(
                                            Modifier.fillMaxWidth().clickable { onOpen(t.id) }.padding(horizontal = 16.dp, vertical = 10.dp),
                                            verticalArrangement = Arrangement.spacedBy(4.dp),
                                        ) {
                                            Text(title, fontWeight = FontWeight.Medium, color = p.ink, maxLines = 2, overflow = TextOverflow.Ellipsis)
                                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                                                if (isRunning) Text(tr("Running"), style = MaterialTheme.typography.labelSmall, color = p.live)
                                                else if (ViewRule.needsYou(t)) Text(tr("Needs you"), style = MaterialTheme.typography.labelSmall, color = p.ink)
                                                else if (job.paused != null) Text(tr("Paused"), style = MaterialTheme.typography.labelSmall, color = p.danger)
                                                Text(dev.taskdesk.mobile.RepeatSchedule.cronWords(job.cron) { k, v -> tr(k, *v) }, style = MaterialTheme.typography.labelSmall, color = p.inkMuted, maxLines = 1)
                                            }
                                            if (t.title != title) Text(t.title, style = MaterialTheme.typography.labelSmall, color = p.inkFaint, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                            if (own && jobId != null) {
                                                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                                    androidx.compose.material3.TextButton(enabled = !isRunning, onClick = { scheduledRunNow(t.id, jobId) }) { Text(tr("Run now")) }
                                                    androidx.compose.material3.TextButton(onClick = { scheduledPause(t.id, jobId, job.paused != null) }) { Text(if (job.paused == null) tr("Pause") else tr("Resume")) }
                                                    androidx.compose.material3.TextButton(onClick = { editSchedule = Triple(t.id, jobId, job.cron) }) { Text(tr("Edit schedule")) }
                                                    androidx.compose.material3.TextButton(onClick = { deleteSchedule = t.id to jobId }) { Text(tr("Delete"), color = p.danger) }
                                                }
                                            }
                                        }
                                        HorizontalDivider(color = p.line, modifier = Modifier.padding(start = 16.dp))
                                    }
                                }
                            }
                        }
                    } else (if (byProject) top else sections).forEach { s ->
                        if (s.head != null) item(key = "head-" + s.head.substringBefore(" ·")) {
                            val offer = s.head.startsWith(OFFER_HEAD)
                            Row(Modifier.semantics(mergeDescendants = true) { heading() }.padding(start = 16.dp, top = 14.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                                if (offer) { Icon(Glyphs.Handover, null, tint = p.info, modifier = Modifier.size(14.dp)); Spacer(Modifier.width(6.dp)) }
                                Text(sectionHead(s.head), style = MaterialTheme.typography.labelMedium, fontWeight = if (offer) FontWeight.SemiBold else FontWeight.Medium, color = if (offer) p.info else p.inkMuted)
                            }
                        }
                        if (s.head?.startsWith("Needs you") == true && s.rows.isEmpty() && loaded) item(key = "needs-empty") {
                            Text(if (everyone) tr("Nothing waits for anyone.") else tr("Nothing needs you."), color = p.inkFaint, style = MaterialTheme.typography.bodyMedium,
                                modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp), textAlign = androidx.compose.ui.text.style.TextAlign.Center)
                        }
                        rowItems(s.rows)
                    }
                    // Sorted by projects: each project under its heading (chevron, name, count, its menu), then No project.
                    if (segment != Segment.FLOWS || pick != null) projectSections.forEach { ps ->
                        val pid = ps.projectId
                        item(key = "project-" + (pid ?: "none")) {
                            if (pid == null) Text(tr(dev.taskdesk.mobile.Projects.NO_PROJECT) + " · " + ps.count, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Medium, color = p.inkMuted,
                                modifier = Modifier.semantics { heading() }.padding(start = 16.dp, top = 14.dp, bottom = 4.dp))
                            else ProjectHead(ps.name.orEmpty(), ps.count, pid in foldedProjects, onFold = { onFoldProject(pid) },
                                onOpen = onOpenProject?.let { { it(pid) } }, onNew = onNewInProject?.takeIf { !offline }?.let { { it(pid) } })
                        }
                        rowItems(ps.ids.mapNotNull { projectRowOf[it] })
                    }
                    // The archive's end while more pages wait: loads the next one when it scrolls into view (the first
                    // when the Archive opens). Its key changes with each page, so the next end loads again.
                    if (segment == Segment.ARCHIVE && (archiveMore || rows.isEmpty())) item(key = "archive-more-${tasks.size}") {
                        androidx.compose.runtime.LaunchedEffect(tasks.size) { onArchiveMore() }
                        if (archiveMore) Column {
                            repeat(if (rows.isEmpty()) 5 else 2) { i ->
                                TaskRowSkeleton(i)
                                HorizontalDivider(color = p.line, modifier = Modifier.padding(start = 16.dp))
                            }
                        }
                    }
                    botsSection(botRows, botFolds, onOpen)
                    // Under the chats: Later, Scheduled and Archived as one row of tiles (respecting Settings › App › Sidebar).
                    if (!sub && loaded && want.isEmpty()) item(key = "view-tiles") {
                        val count = { s: Segment -> listFor(shown, s, workingChip = workingChip, botsOn = botsOn, viewer = viewer).count { it.second.id !in hidden } }
                        ViewTiles(
                            listOfNotNull(
                                if (showLater) ViewTile(Segment.LATER, Glyphs.Schedule, count(Segment.LATER)) else null,
                                if (showScheduled) ViewTile(Segment.FLOWS, Glyphs.Event, count(Segment.FLOWS)) else null,
                                ViewTile(Segment.ARCHIVE, Glyphs.Archive,
                                    when {
                                        offline -> null
                                        viewer.shared && !everyone -> archiveMine
                                        else -> archiveTotal
                                    },
                                    loading = !offline && archiveTotal == null && archiveLoading,
                                ),
                            ),
                            onSegment,
                        )
                    }
                }
            }
        }
    }
    editSchedule?.let { (taskId, jobId, currentCron) ->
        RepeatPickerSheet(
            initial = dev.taskdesk.mobile.RepeatSchedule.fromCron(currentCron),
            edit = true,
            onSave = { picked ->
                val cron = picked.toCron()
                if (cron != null && cron != currentCron) {
                    onScheduleAction?.invoke(taskId, "schedule-time", mapOf("jobId" to jobId, "cron" to cron, "tz" to java.util.TimeZone.getDefault().id))
                }
            },
            onDismiss = { editSchedule = null },
        )
    }
    deleteSchedule?.let { (taskId, jobId) ->
        androidx.compose.material3.AlertDialog(
            onDismissRequest = { deleteSchedule = null },
            title = { Text(tr("Delete schedule?")) },
            text = { Text(tr("The chat stays; it no longer runs on this schedule.")) },
            dismissButton = { androidx.compose.material3.TextButton(onClick = { deleteSchedule = null }) { Text(tr("Cancel")) } },
            confirmButton = {
                androidx.compose.material3.TextButton(onClick = {
                    deleteSchedule = null
                    onScheduleAction?.invoke(taskId, "unschedule", mapOf("jobId" to jobId))
                }) { Text(tr("Delete"), color = p.danger) }
            },
        )
    }
}

/** A project's heading in the task list: a tap folds it (the chevron says which way), the count shows always; the
 *  menu opens the project's page or starts a task in it. */
@Composable
private fun ProjectHead(name: String, count: Int, folded: Boolean, onFold: () -> Unit, onOpen: (() -> Unit)?, onNew: (() -> Unit)?) {
    val p = LocalPalette.current
    var menu by remember { mutableStateOf(false) }
    Row(
        Modifier.fillMaxWidth().clickable(onClickLabel = if (folded) tr("Unfold") else tr("Fold"), onClick = onFold).semantics { heading() }
            .padding(start = 12.dp, top = 10.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(if (folded) Icons.AutoMirrored.Filled.KeyboardArrowRight else Icons.Filled.KeyboardArrowDown, null, tint = p.inkMuted, modifier = Modifier.size(18.dp))
        Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically) {
            Text(name, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold, color = p.ink, maxLines = 1, overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f, fill = false).padding(start = 4.dp))
            Text("$count", style = MaterialTheme.typography.labelMedium, color = p.inkFaint, modifier = Modifier.padding(start = 6.dp))
        }
        if (onNew != null) IconButton(onClick = onNew) { Icon(Icons.Filled.Add, tr("New chat in {project}", "project" to name), tint = p.inkMuted, modifier = Modifier.size(20.dp)) }
        if (onOpen != null || onNew != null) Box {
            IconButton(onClick = { menu = true }) { Icon(Icons.Filled.MoreVert, tr("More"), tint = p.inkMuted, modifier = Modifier.size(20.dp)) }
            DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                if (onOpen != null) DropdownMenuItem(text = { Text(tr("Open project")) }, onClick = { menu = false; onOpen() })
                if (onNew != null) DropdownMenuItem(text = { Text(tr("New chat in {project}", "project" to name)) }, onClick = { menu = false; onNew() })
            }
        }
    }
}

/** The views that open as pages of their own from the Chats screen's tiles. */
private val SUB_VIEWS = setOf(Segment.LATER, Segment.FLOWS, Segment.ARCHIVE)

/** A sub view's title (and its tile's label). */
private fun subTitle(s: Segment): String = when (s) {
    Segment.LATER -> tr("Later")
    Segment.FLOWS -> tr("Scheduled")
    Segment.ARCHIVE -> tr("Archived")
    else -> tr("Chats")
}

private class ViewTile(val segment: Segment, val icon: androidx.compose.ui.graphics.vector.ImageVector, val count: Int?, val loading: Boolean = false)

/** Later · Scheduled · Archived under the chats: three equal tiles in one rounded card (the Settings cards' look),
 *  each with its icon, label and count (none at 0). */
@Composable
private fun ViewTiles(tiles: List<ViewTile>, onSegment: (Segment) -> Unit) {
    val p = LocalPalette.current
    val shape = RoundedCornerShape(14.dp)
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(top = 20.dp, bottom = 96.dp)
            .height(androidx.compose.foundation.layout.IntrinsicSize.Min)
            .clip(shape).background(p.surface, shape).border(1.dp, p.line, shape),
    ) {
        tiles.forEachIndexed { i, t ->
            if (i > 0) Box(Modifier.width(1.dp).fillMaxHeight().padding(vertical = 12.dp).background(p.line))
            val label = subTitle(t.segment)
            Column(
                Modifier.weight(1f).heightIn(min = 68.dp).clickable(role = Role.Button, onClickLabel = label) { onSegment(t.segment) }
                    .padding(vertical = 10.dp, horizontal = 4.dp)
                    .semantics(mergeDescendants = true) { contentDescription = if ((t.count ?: 0) > 0) "$label, ${t.count}" else label },
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center,
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(t.icon, null, tint = p.inkMuted, modifier = Modifier.size(20.dp))
                    if (t.loading) Skeleton(Modifier.padding(start = 6.dp), width = 24.dp, height = 12.dp)
                    else if ((t.count ?: 0) > 0) Text("${t.count}", style = MaterialTheme.typography.labelMedium, color = p.inkFaint, modifier = Modifier.padding(start = 6.dp))
                }
                Spacer(Modifier.height(4.dp))
                Text(label, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Medium, color = p.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

/** Transition banner: this phone reaches the server over Tailscale, which the next release drops; says to join the
 *  Taskdesk network (ServerInfo.tailscaleNotice). A line like the list's offline and error lines, above the task list
 *  and at the top of Settings › Environments. Remove with the Tailscale code (TAS-298). */
@Composable
internal fun TailscaleNote(text: String) {
    Text(text, color = LocalPalette.current.inkMuted, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp))
}

/** The task list as "Share to…" (SharePickerScreen.kt): what was shared on top, New task (`onNew`), Close. */
class ListPick(val header: @Composable () -> Unit, val onCancel: () -> Unit)

/**
 * A row with the iPhone's swipe actions: swipe left for Archive (To Workflows for a workflow, Unarchive in Archive),
 * swipe right for Remind 1h (Unremind in Later). A long press opens the same actions as a menu. `act` null: a plain row.
 */
@Composable
private fun SwipeRow(
    t: TaskItem,
    act: ((TaskItem, String) -> Unit)?,
    pinned: Boolean = false,
    pin: ((TaskItem, Boolean) -> Unit)? = null,
    unread: Boolean = false,
    seen: ((TaskItem, Boolean) -> Unit)? = null,
    content: @Composable (menu: (() -> Unit)?) -> Unit,
) {
    var menu by remember { mutableStateOf(false) }
    val haptic = LocalHapticFeedback.current
    var delete by remember(t.id) { mutableStateOf(false) }
    if (delete && act != null) DeleteChatDialog(t, { delete = false }) { act(t, "delete") }
    val pinItem: @Composable () -> Unit = {
        if (pin != null) DropdownMenuItem(text = { Text(if (pinned) tr("Unpin") else tr("Pin")) }, onClick = { menu = false; pin(t, !pinned) })
        if (seen != null) DropdownMenuItem(text = { Text(if (unread) tr("Mark as read") else tr("Mark as unread")) }, onClick = { menu = false; seen(t, !unread) })
    }
    if (act == null) {
        // A teammate's task: no swipes, only Pin in the long-press menu.
        if (pin == null && seen == null) { content(null); return }
        Box {
            content { dev.taskdesk.mobile.Haptics.longPress(haptic); menu = true }
            DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) { pinItem() }
        }
        return
    }
    val p = LocalPalette.current
    val actions = rowActionsOf(t)
    val state = rememberSwipeToDismissBoxState(confirmValueChange = { v ->
        val a = when (v) {
            SwipeToDismissBoxValue.EndToStart -> actions.trailing
            SwipeToDismissBoxValue.StartToEnd -> actions.leading
            SwipeToDismissBoxValue.Settled -> null
        }
        if (a != null) act(t, a.first)
        // The row snaps back; the Store takes it out of the list at once (hidden) until Taskdesk's list has the change.
        false
    })
    Box {
        SwipeToDismissBox(
            state = state,
            enableDismissFromStartToEnd = actions.leading != null,
            enableDismissFromEndToStart = actions.trailing != null,
            backgroundContent = {
                val toStart = state.dismissDirection == SwipeToDismissBoxValue.EndToStart
                val a = if (toStart) actions.trailing else actions.leading
                val strong = toStart && a?.first == "archive"
                Box(
                    Modifier.fillMaxSize().background(if (strong) p.ink else p.surfaceStrong).padding(horizontal = 20.dp),
                    contentAlignment = if (toStart) Alignment.CenterEnd else Alignment.CenterStart,
                ) {
                    if (a != null) Text(rowActionLabel(a.second), color = if (strong) p.onInk else p.ink, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.labelLarge)
                }
            },
        ) { Box(Modifier.background(p.bg)) { content { dev.taskdesk.mobile.Haptics.longPress(haptic); menu = true } } }
        DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
            pinItem()
            actions.leading?.let { (name, _) ->
                DropdownMenuItem(text = { Text(if (name == "remind") tr("Remind in 1 hour") else tr("Unremind")) }, onClick = { menu = false; act(t, name) })
            }
            actions.trailing?.let { (name, label) ->
                DropdownMenuItem(text = { Text(rowActionLabel(label)) }, onClick = { menu = false; act(t, name) })
            }
            DropdownMenuItem(text = { Text(tr("Delete"), color = p.danger) }, onClick = { menu = false; delete = true })
        }
    }
}

/** A loading row: the shape of a task row (dot, title, badge/folder and right time), with the shared shimmer (Loading.kt). */
@Composable
private fun TaskRowSkeleton(index: Int) {
    val widths = listOf(0.72f, 0.55f, 0.84f, 0.62f, 0.78f, 0.5f)
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 14.dp).semantics { contentDescription = tr("Loading chats") }) {
        Skeleton(Modifier.padding(top = 4.dp), width = 8.dp, height = 8.dp, radius = 4.dp)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.weight(1f)) { Skeleton(Modifier.fillMaxWidth(widths[index % widths.size]), height = 14.dp) }
                Spacer(Modifier.width(10.dp))
                Skeleton(width = 34.dp, height = 11.dp)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (index % 3 == 0) Skeleton(width = 54.dp, height = 14.dp, radius = 7.dp)
                Skeleton(width = 70.dp, height = 11.dp)
            }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun TaskRow(t: TaskItem, v: View, unread: Boolean = false, owner: dev.taskdesk.mobile.api.PersonItem? = null, offerFrom: String? = null, query: String = "", onClick: () -> Unit, onLongClick: (() -> Unit)? = null) {
    val p = LocalPalette.current
    val text = RowStatus.text(t, v)
    val since = if (t.busy) t.turnStartedAt else null
    val title = highlighted(RowStatus.title(t), query, searchHitColor())
    // One line, like the desktop sidebar: the icon, the title, a robot glyph for a Bot, then the run time while it works.
    // The task open beside the list on a wide screen is shaded (WideFrame.kt).
    Row(
        Modifier.fillMaxWidth().background(if (LocalOpenTask.current == t.id) p.bubble else if (offerFrom != null) p.info.copy(alpha = 0.1f) else Color.Transparent)
            .combinedClickable(onClick = onClick, onLongClick = onLongClick, onLongClickLabel = if (onLongClick != null) tr("Actions") else null)
            .padding(horizontal = 16.dp, vertical = 14.dp)
            // i18n-ignore: the title and status are translated already, "Bot" is the same word
            .semantics(mergeDescendants = true) { contentDescription = "${RowStatus.title(t)}, $text${if (t.bot != null) ", Bot" else ""}" },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // A handover offered to me: the handover mark instead of the status mark (web/takeover.ts offeredToMe).
        // Bots draw their round Taskdesk avatar with on-Bot status in the same slot so titles start at the same point.
        if (offerFrom != null) {
            Box(Modifier.size(24.dp), contentAlignment = Alignment.Center) { StatusMark(StatusKind.HANDOVER) }
        } else if (t.bot != null) {
            BotFace(
                face = t.bot.face ?: dev.taskdesk.mobile.BotRules.DEFAULT_FACE,
                state = BotAvatarState.from(RowStatus.mark(RowStatus.input(t, v))),
                size = 24.dp,
            )
        } else {
            Box(Modifier.size(24.dp), contentAlignment = Alignment.Center) { RowMark(RowStatus.mark(RowStatus.input(t, v))) }
        }
        Spacer(Modifier.width(12.dp))
        owner?.let { OwnerBadge(it); Spacer(Modifier.width(6.dp)) }
        // Priority: an amber bolt before the title, and how long it still lasts when it has an end.
        val priority = t.isPriority()
        if (priority) {
            Icon(Glyphs.Bolt, tr("Priority"), tint = p.amber, modifier = Modifier.size(16.dp))
            Spacer(Modifier.width(4.dp))
        }
        if (offerFrom != null) Column(Modifier.weight(1f)) {
            Text(title, fontWeight = if (unread) FontWeight.ExtraBold else FontWeight.Medium, color = p.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(tr("From {name} · take it over?", "name" to offerFrom), style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, color = p.info, maxLines = 1, overflow = TextOverflow.Ellipsis)
        } else Text(title, fontWeight = if (unread) FontWeight.ExtraBold else FontWeight.Medium, color = p.ink, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
        if (priority) Priority.left(t)?.let { left ->
            Text(left, style = MaterialTheme.typography.labelSmall, color = p.amber, fontWeight = FontWeight.Medium, maxLines = 1)
        }
        if (since != null) {
            Box(Modifier.width(58.dp), contentAlignment = Alignment.CenterEnd) { RunTime(since.toLong()) }
        }
    }
}

/** How long a working task's turn has run (12m 04s), ticking once a second. */
@Composable
private fun RunTime(since: Long) {
    val p = LocalPalette.current
    var now by remember { mutableStateOf(System.currentTimeMillis()) }
    LaunchedEffect(since) { while (true) { delay(1000); now = System.currentTimeMillis() } }
    val s = ((now - since) / 1000).coerceAtLeast(0)
    val text = if (s < 60) "${s}s" else if (s < 3600) "${s / 60}m ${"%02d".format(s % 60)}s" else "${s / 3600}h ${s % 3600 / 60}m"
    Text(text, style = MaterialTheme.typography.labelSmall, color = p.inkFaint, maxLines = 1, softWrap = false)
}

@Composable
private fun RowMark(mark: RowStatus.Mark) {
    StatusMark(when (mark) {
        RowStatus.Mark.WORKING -> StatusKind.WORKING
        RowStatus.Mark.QUESTION -> StatusKind.ASKS
        RowStatus.Mark.PASSKEY -> StatusKind.APPROVE
        RowStatus.Mark.ERROR -> StatusKind.FAILED
        RowStatus.Mark.LIMIT -> StatusKind.LIMIT
        RowStatus.Mark.DONE -> StatusKind.DONE
        RowStatus.Mark.LATER -> StatusKind.LATER
        RowStatus.Mark.WORKFLOW -> StatusKind.WORKFLOW
        RowStatus.Mark.ARCHIVED -> StatusKind.ARCHIVED
        RowStatus.Mark.IDLE -> StatusKind.IDLE
    })
}

/** A segmented control whose segments are as wide as their labels need (weight by length), for five segments on a phone. */
@Composable
fun FittedSegments(labels: List<String>, selected: Int, onSelect: (Int) -> Unit, modifier: Modifier = Modifier) {
    val outline = MaterialTheme.colorScheme.outline
    val shape = RoundedCornerShape(50)
    Row(modifier.height(40.dp).clip(shape).border(1.dp, outline, shape)) {
        labels.forEachIndexed { i, label ->
            if (i > 0) Box(Modifier.width(1.dp).fillMaxHeight().background(outline))
            val on = i == selected
            Box(
                Modifier.weight(label.length + 2f).fillMaxHeight()
                    .background(if (on) MaterialTheme.colorScheme.secondaryContainer else Color.Transparent)
                    .selectable(selected = on, role = Role.Tab, onClick = { onSelect(i) }),
                contentAlignment = Alignment.Center,
            ) {
                Text(label, maxLines = 1, softWrap = false, style = MaterialTheme.typography.labelMedium,
                    color = if (on) MaterialTheme.colorScheme.onSecondaryContainer else MaterialTheme.colorScheme.onSurface)
            }
        }
    }
}

/** "Just now" under a minute (Android's own text would say "0 minutes ago"), else "5 minutes ago", "Yesterday", … */
internal fun ago(at: Long, now: Long = System.currentTimeMillis()): String {
    if (now - at in 0 until 60_000) return tr("Just now")
    // Android's own words follow the phone's language; in German the app's own (the phone may be in English).
    if (dev.taskdesk.mobile.I18n.lang == dev.taskdesk.mobile.Lang.DE && now >= at) {
        val m = (now - at) / 60_000
        return when {
            m < 60 -> tr("{n} min ago", "n" to m)
            m < 24 * 60 -> tr("{n} h ago", "n" to m / 60)
            else -> tr("{n} days ago", "n" to m / (24 * 60))
        }
    }
    return DateUtils.getRelativeTimeSpanString(at, now, DateUtils.MINUTE_IN_MILLIS).toString()
}

/** Whose task it is, on a shared server: the person's profile picture (else the initial in their color), then the name
 *  (the iPhone's OwnerBadge). */
@Composable
fun OwnerBadge(person: dev.taskdesk.mobile.api.PersonItem, showName: Boolean = true) {
    val p = LocalPalette.current
    val color = person.color?.takeIf { it.length == 7 && it.startsWith("#") }?.let { runCatching { Color(android.graphics.Color.parseColor(it)) }.getOrNull() } ?: p.inkMuted
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp),
        modifier = Modifier.semantics(mergeDescendants = true) { contentDescription = tr("{name}'s chat", "name" to person.name) }) {
        Box(Modifier.size(16.dp).clip(CircleShape).background(color, CircleShape), contentAlignment = Alignment.Center) {
            val media = dev.taskdesk.mobile.ui.LocalMedia.current
            // A picture that does not load leaves the initial (MediaLoader.avatar, kept per address).
            val pic by androidx.compose.runtime.produceState<androidx.compose.ui.graphics.ImageBitmap?>(null, person.avatar) {
                value = person.avatar?.let { media.avatar(it) }
            }
            val shown = pic
            if (shown != null) androidx.compose.foundation.Image(shown, null, Modifier.size(16.dp), contentScale = androidx.compose.ui.layout.ContentScale.Crop)
            else Text(person.initial, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 10.sp, lineHeight = 10.sp)
        }
        if (showName) Text(person.name, style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Medium, color = p.inkMuted, maxLines = 1)
    }
}

/** A section head of sectionsOf / sectionsWithPins ("Needs you · 3", tested in English) in the app's language. */
private fun sectionHead(head: String): String {
    val name = head.substringBefore(" · ")
    return if (name == head) tr(head) else tr(name) + " · " + head.substringAfter(" · ")
}

/** A swipe's word of rowActionsOf (tested in English) in the app's language; "Archive" is the verb there. */
private fun rowActionLabel(label: String): String = if (label == "Archive") tr("Archive##verb") else tr(label)

/** The task list's title with the current server's name under it; a tap lists the saved servers (a check on the
 *  current one) and "Add server…" (web/servers.ts serverLabels). */
@Composable
private fun ServerSwitcher(servers: ServerChoice) {
    val p = LocalPalette.current
    var open by remember { mutableStateOf(false) }
    Box {
        Row(
            Modifier.clip(RoundedCornerShape(8.dp)).clickable { open = true }.padding(end = 4.dp)
                .semantics { contentDescription = tr("Server: {name}. Switch server", "name" to (servers.currentLabel ?: "")) },
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column {
                Text(tr("Chats"), fontWeight = FontWeight.SemiBold)
                servers.currentLabel?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = p.inkMuted, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis) }
            }
            Icon(androidx.compose.material.icons.Icons.Filled.ArrowDropDown, null, tint = p.inkMuted, modifier = Modifier.size(20.dp))
        }
        DropdownMenu(open, onDismissRequest = { open = false }) {
            servers.entries.forEach { e ->
                val here = e.id == servers.current
                DropdownMenuItem(
                    text = { Text(e.label, fontWeight = if (here) FontWeight.SemiBold else null, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis) },
                    leadingIcon = { if (here) Icon(Icons.Filled.Check, tr("Current")) else Spacer(Modifier.size(24.dp)) },
                    onClick = { open = false; if (!here) servers.onSwitch(e.id) },
                )
            }
            HorizontalDivider(color = p.line)
            DropdownMenuItem(
                text = { Text(tr("Add server…")) },
                leadingIcon = { Icon(Icons.Filled.Add, null) },
                onClick = { open = false; servers.onAdd() },
            )
        }
    }
}

/** The Chats list's filter (top right), the desktop sidebar's menu (web/SideSort.tsx) on the phone: Show (Only mine or
 *  Everyone, on a shared server with Only my tasks off) and Sort into (One list or Projects, while the person has
 *  projects; the same setting as the computer). Tinted while not at the defaults; nothing to pick, no button. */
@Composable
private fun ListFilterMenu(who: Who, onWho: (Who) -> Unit, whoShown: Boolean, projects: dev.taskdesk.mobile.ProjectsInfo?, onSort: (String) -> Unit) {
    val p = LocalPalette.current
    val hasProjects = projects?.projects?.isNotEmpty() == true
    if (!whoShown && !hasProjects) return
    val sort = if (projects?.sort == "folders") "folders" else "list"
    val active = (whoShown && who == Who.ALL) || (hasProjects && sort == "folders")
    var open by remember { mutableStateOf(false) }
    Box {
        IconButton(onClick = { open = true }) { Icon(Glyphs.Filter, tr("Sort and filter chats"), tint = if (active) p.info else p.inkMuted) }
        androidx.compose.material3.DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            if (whoShown) {
                FilterHead(tr("Show"))
                FilterItem(tr("Only mine"), who == Who.MINE) { open = false; onWho(Who.MINE) }
                FilterItem(tr("Everyone"), who == Who.ALL) { open = false; onWho(Who.ALL) }
            }
            if (hasProjects) {
                if (whoShown) androidx.compose.material3.HorizontalDivider()
                FilterHead(tr("Sort into"))
                FilterItem(tr("One list"), sort == "list") { open = false; onSort("list") }
                FilterItem(tr("Projects"), sort == "folders") { open = false; onSort("folders") }
            }
        }
    }
}

/** The same filter button with only its Show part (Only mine or Everyone), for the To-dos page (ui/IssuesScreen.kt):
 *  one menu for chats and to-dos, as on the computer (web/SideSort.tsx ShowWho). Tinted while it shows Everyone. */
@Composable
internal fun ShowWhoMenu(label: String, everyone: Boolean, onMine: () -> Unit, onEveryone: () -> Unit) {
    val p = LocalPalette.current
    var open by remember { mutableStateOf(false) }
    Box {
        IconButton(onClick = { open = true }) { Icon(Glyphs.Filter, label, tint = if (everyone) p.info else p.inkMuted) }
        androidx.compose.material3.DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            FilterHead(tr("Show"))
            FilterItem(tr("Only mine"), !everyone) { open = false; onMine() }
            FilterItem(tr("Everyone"), everyone) { open = false; onEveryone() }
        }
    }
}

@Composable
private fun FilterHead(text: String) {
    Text(text, color = LocalPalette.current.inkFaint, style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp))
}

@Composable
private fun FilterItem(label: String, on: Boolean, pick: () -> Unit) {
    androidx.compose.material3.DropdownMenuItem(
        text = { Text(label, fontWeight = if (on) FontWeight.SemiBold else null) },
        trailingIcon = { if (on) Icon(Icons.Filled.Check, null, tint = LocalPalette.current.ink) },
        onClick = pick,
    )
}
