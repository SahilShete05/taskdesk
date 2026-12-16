@file:OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)

package dev.taskdesk.mobile.ui

import android.content.ClipData
import androidx.compose.foundation.draganddrop.dragAndDropSource
import androidx.compose.foundation.draganddrop.dragAndDropTarget
import androidx.compose.ui.draganddrop.DragAndDropEvent
import androidx.compose.ui.draganddrop.DragAndDropTarget
import androidx.compose.ui.draganddrop.DragAndDropTransferData
import androidx.compose.ui.draganddrop.toAndroidDragEvent
import androidx.compose.runtime.rememberUpdatedState
import dev.taskdesk.mobile.tr
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Clear
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SwipeToDismissBox
import androidx.compose.material3.SwipeToDismissBoxValue
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.rememberSwipeToDismissBoxState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import dev.taskdesk.mobile.IssueRules
import dev.taskdesk.mobile.Store
import dev.taskdesk.mobile.TodoRules
import dev.taskdesk.mobile.api.Issue
import dev.taskdesk.mobile.api.IssueLabel
import dev.taskdesk.mobile.api.IssueList
import dev.taskdesk.mobile.api.TaskItem
import androidx.compose.foundation.border
import androidx.compose.ui.draw.clip
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** What the To-dos tab does. */
class IssueActions(
    val changeTag: (IssueLabel?, String?, String?) -> Unit,
    val delete: (Issue) -> Unit,
    val newGroup: (String, (String) -> Unit) -> Unit,
    val view: (Store.IssueView) -> Unit,
    val edit: (Issue, Map<String, Any?>) -> Unit,
    val done: (Issue) -> Unit,
    /** A new to-do. */
    val add: (Map<String, Any?>) -> Unit,
    val openTask: (String) -> Unit,
    val refresh: () -> Unit,
    /** Simple checklist or advanced (`todoStyle`, the person's own setting, the same as Settings › To-dos). */
    val setStyle: (String) -> Unit = {},
    /** "Let an agent do it": a new task does the to-do (`note`: changed notes along with it) and opens. */
    val handOff: (Issue, String?) -> Unit = { _, _ -> },
)

/**
 * The To-dos tab (docs/todos.md, the web's To-dos page): things people do, in the person's style (`simple`, their
 * `todoStyle`). Simple, the default: a plain checklist by due date (Overdue, Today, Next 7 days, Later, No date), a
 * circle ticks it (struck through for 3 s, then down to a folded Done). Advanced: one list in sections by the
 * grouping, status by default, or a board grouped by who does it. Like Linear's
 * phone app it starts in list view. Board columns scroll horizontally. Mine · Everyone only with several people, group chips
 * once groups exist, search. What agents do never shows (IssueRules.forPeople).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun IssuesScreen(
    list: IssueList,
    tasks: List<TaskItem>,
    view: Store.IssueView,
    offline: Boolean,
    simple: Boolean,
    actions: IssueActions,
    /** The to-do being handed to an agent right now (its id). */
    handing: String? = null,
    /** How long done ones stay (Settings › To-dos › Show done ones, PersonalPrefs.doneWindowMs). */
    doneMs: Double = IssueRules.RECENT_MS,
) {
    val p = LocalPalette.current
    // Several people on this server: Mine · Everyone shows (web/issues.ts whoShown).
    val team = IssueRules.whoShown(list.people.size)
    // Ticked in the simple list a moment ago: struck through in their place for 3 s, then down to Done.
    var justDone by remember { mutableStateOf(setOf<String>()) }
    val scope = rememberCoroutineScope()
    var tagsOpen by remember { mutableStateOf(false) }
    if (tagsOpen) TagsDialog(list.labels, { tagsOpen = false }, actions.changeTag)
    var more by remember { mutableStateOf(false) }
    var group by rememberSaveable { mutableStateOf<String?>(null) }
    var query by rememberSaveable { mutableStateOf("") }
    var searching by rememberSaveable { mutableStateOf(false) }
    var showOlder by rememberSaveable { mutableStateOf(false) }
    var openDone by rememberSaveable { mutableStateOf(false) }
    var editing by remember { mutableStateOf<String?>(null) }
    var adding by remember { mutableStateOf(false) }
    var display by remember { mutableStateOf(false) }
    val ctx = IssueRules.GroupCtx(list.me, list.people.map { it.id }, list.groups.map { it.id }, list.labels.map { it.name })
    var draft by remember { mutableStateOf<IssueDefaults?>(null) }
    // The lanes shown as sections under the filter (web/issues.ts boardLaneIds): with several people Mine has no Todo.
    LaunchedEffect(view.groupBy, view.board) { showOlder = false }
    val shownLanes = IssueRules.boardLanes(view.who, team)
    val byTaskId = remember(tasks) { tasks.associateBy { it.id } }
    // The group chips: under Mine with several people only the groups with a to-do of mine on screen, Done counted
    // while it shows (web/Issues.tsx `tabs`, IssueRules.mineGroupIds); else every group. A picked group whose chip is
    // gone falls back to All.
    val mineIds = IssueRules.mineGroupIds(IssueRules.filter(list.issues, view.who, null, query, list.me, team, simple), view.who, list.me, team, simple,
        windowMs = if (!simple && showOlder) Double.POSITIVE_INFINITY else doneMs)
    val chipGroups = list.groups.filter { mineIds?.contains(it.id) ?: true }
    val noGroup = mineIds?.contains("none") ?: list.issues.any { it.group.isNullOrEmpty() }
    val validGroup = group?.takeIf { id -> if (id == "none") noGroup else chipGroups.any { it.id == id } }
    LaunchedEffect(group, validGroup) { if (group != validGroup) group = validGroup }
    val shown = IssueRules.filter(list.issues, view.who, validGroup, query, list.me, team, simple)
    var newGroup by remember { mutableStateOf(false) }
    if (newGroup) NewGroupDialog(tr("Name"), onDismiss = { newGroup = false }) { name ->
        newGroup = false
        actions.newGroup(name) { id ->
            if (mineIds == null) group = id
            else { draft = IssueDefaults("todo", list.me, id); adding = true }
        }
    }

    Scaffold(
        containerColor = p.bg,
        topBar = {
            TopAppBar(
                title = { Text(tr("To-dos"), fontWeight = FontWeight.SemiBold) },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = p.bg),
                actions = {
                    // Whose to-dos: the Chats list's filter menu (ShowWhoMenu), only with several people.
                    if (team) ShowWhoMenu(tr("Whose to-dos"), view.who == IssueRules.Who.ALL, { actions.view(view.copy(who = IssueRules.Who.MINE)) }, { actions.view(view.copy(who = IssueRules.Who.ALL)) })
                    IconButton(onClick = { searching = !searching; if (!searching) query = "" }) {
                        Icon(if (searching) Icons.Filled.Close else Icons.Filled.Search, if (searching) tr("Close the search") else tr("Search to-dos"))
                    }

                    if (simple) {
                        // The simple list has no Display options: only the way to the advanced page (web: More ›).
                        Box {
                            IconButton(onClick = { more = true }) { Icon(Icons.Filled.MoreVert, tr("More")) }
                            DropdownMenu(expanded = more, onDismissRequest = { more = false }) {
                                DropdownMenuItem(text = { Text(tr("Advanced to-dos: board, status, priority")) }, enabled = !offline, onClick = { more = false; actions.setStyle("advanced") })
                            }
                        }
                    } else {
                        // Display (Linear's Display options on the phone): grouping, ordering.
                        TextButton(onClick = { display = true }) {
                            Text(tr("Display"), color = p.ink, maxLines = 1)
                            Icon(Icons.Filled.ArrowDropDown, null, tint = p.inkMuted, modifier = Modifier.size(18.dp))
                        }
                    }
                },
            )
        },
        floatingActionButton = {
            if (!offline) FloatingActionButton(onClick = { adding = true }, containerColor = p.ink, contentColor = p.onInk) { Icon(Icons.Filled.Add, tr("New to-do")) }
        },
    ) { pad ->
        Column(Modifier.padding(pad).fillMaxSize()) {
            if (searching) {
                TextField(
                    value = query, onValueChange = { query = it }, singleLine = true,
                    placeholder = { Text(tr("Search to-dos")) },
                    leadingIcon = { Icon(Icons.Filled.Search, null) },
                    trailingIcon = { if (query.isNotEmpty()) IconButton(onClick = { query = "" }) { Icon(Icons.Filled.Clear, tr("Clear")) } },
                    shape = RoundedCornerShape(12.dp),
                    colors = TextFieldDefaults.colors(focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent, focusedContainerColor = p.surfaceStrong, unfocusedContainerColor = p.surfaceStrong),
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp),
                )
            }
            // The groups (once there are any); whose to-dos is the filter menu in the top bar.
            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                if (chipGroups.isNotEmpty() || noGroup) {
                    FilterChip(selected = group == null, onClick = { group = null }, label = { Text(tr("All")) })
                    chipGroups.forEach { g ->
                        FilterChip(
                            selected = group == g.id, onClick = { group = if (group == g.id) null else g.id },
                            label = { Text(g.name) },
                            leadingIcon = { Box(Modifier.size(8.dp).background(groupColor(g.color, p.inkFaint), CircleShape)) },
                        )
                    }
                    if (noGroup) FilterChip(selected = group == "none", onClick = { group = "none" }, label = { Text(tr("No group")) })
                }
                if (!offline) {
                    IconButton(onClick = { newGroup = true }) { Icon(Icons.Filled.Add, tr("New group")) }
                    TextButton(onClick = { tagsOpen = true }) { Text(tr("Manage tags")) }
                }
            }
            if (offline) Text(tr("Offline · view only"), color = p.inkFaint, style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp))

            if (simple) {
                // The simple checklist (web/Issues.tsx `simpleList`): a just ticked one keeps its place for 3 s.
                fun check(i: Issue) {
                    val real = list.issues.firstOrNull { it.id == i.id } ?: i
                    val closed = IssueRules.closed(real)
                    if (closed) justDone = justDone - i.id
                    else {
                        justDone = justDone + i.id
                        scope.launch { delay(3_000); justDone = justDone - i.id }
                    }
                    actions.edit(real, mapOf("status" to if (closed) "todo" else "done"))
                }
                val open = shown.filter { !IssueRules.closed(it) || it.id in justDone }.map { if (it.id in justDone) it.copy(status = "todo") else it }
                val secs = IssueRules.dueSections(open)
                val done = shown.filter { IssueRules.closed(it) && it.id !in justDone && IssueRules.recentDone(it, windowMs = doneMs) }.sortedWith(IssueRules.byDone)
                val others = IssueRules.othersShown(shown, list.me)
                val simpleRow: @Composable (Issue) -> Unit = { i ->
                    Box(Modifier.padding(horizontal = 16.dp, vertical = 4.dp).clip(RoundedCornerShape(12.dp)).border(0.5.dp, p.line, RoundedCornerShape(12.dp))) {
                        SimpleIssueRow(i, list, ticked = IssueRules.closed(i) || i.id in justDone, showGroup = group == null, others = others, enabled = !offline, onTick = { check(i) }, agentStatus = i.agentTask?.let { byTaskId[it]?.status },
                            onAgent = i.agentTask?.let { id -> { actions.openTask(id) } }
                                ?: if (offline || handing != null || IssueRules.closed(i)) null else ({ actions.handOff(i, null) })) { editing = i.id }
                    }
                }
                LazyColumn(Modifier.fillMaxSize()) {
                    if (secs.isEmpty()) item("empty") { Empty(if (query.isNotBlank()) tr("No to-do matches.") else tr("Nothing to do.")) }
                    secs.forEach { (b, rows) ->
                        item("h-$b") {
                            Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 6.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Text(TodoRules.bucketName(b), style = MaterialTheme.typography.labelLarge, color = if (b == "Overdue") p.danger else p.ink, fontWeight = FontWeight.SemiBold)
                                Text("${rows.size}", style = MaterialTheme.typography.labelLarge, color = p.inkFaint)
                            }
                        }
                        items(rows, key = { "$b/${it.id}" }) { simpleRow(it) }
                    }
                    if (done.isNotEmpty()) {
                        item("h-done") {
                            Row(
                                Modifier.fillMaxWidth().clickable { openDone = !openDone }.padding(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 6.dp),
                                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                Text(tr("Done"), style = MaterialTheme.typography.labelLarge, color = p.ink, fontWeight = FontWeight.SemiBold)
                                Text("${done.size}", style = MaterialTheme.typography.labelLarge, color = p.inkFaint)
                                Icon(if (openDone) Icons.Filled.KeyboardArrowDown else Icons.Filled.KeyboardArrowRight, if (openDone) tr("Hide done to-dos") else tr("Show done to-dos"), tint = p.inkFaint, modifier = Modifier.size(18.dp))
                            }
                        }
                        if (openDone) items(done, key = { "done/${it.id}" }) { simpleRow(it) }
                    }
                    item("end") { Spacer(Modifier.height(88.dp)) }
                }
            } else {
                val columns = if (view.groupBy == IssueRules.GroupBy.WHO) {
                    val lanes = if (view.board) shownLanes else listOf(IssueRules.Lane.PEOPLE, IssueRules.Lane.BACKLOG, IssueRules.Lane.DONE).filter { it in shownLanes }
                    lanes.map { lane ->
                        val rows = IssueRules.lane(shown, lane, view.order, view.desc)
                        IssueColumn(lane.name, IssueRules.laneName(lane, view.who, team), rows)
                    }
                } else {
                    IssueRules.groupIssues(shown, view.groupBy, ctx, IssueRules.doneLast(IssueRules.sorter(view.order, view.desc)),
                        empty = view.board && view.groupBy in IssueRules.FIXED_KEYS)
                        .filterNot { (key, rows) -> key == "canceled" && rows.isEmpty() }
                        .map { (key, rows) -> IssueColumn(key, IssueRules.groupName(view.groupBy, key, list), rows) }
                }
                AdvancedIssues(columns, list, view, offline, doneMs, showOlder, { showOlder = !showOlder },
                    open = { editing = it.id }, actions = actions) { col ->
                    val by = view.groupBy
                    val status = when {
                        by == IssueRules.GroupBy.STATUS -> col.key
                        by == IssueRules.GroupBy.WHO && col.key != "PEOPLE" -> col.key.lowercase()
                        else -> "todo"
                    }
                    draft = IssueDefaults(status, if (status == "backlog") null else list.me,
                        if (by == IssueRules.GroupBy.GROUP) col.key.ifEmpty { null } else validGroup?.takeUnless { it == "none" },
                        if (by == IssueRules.GroupBy.PRIORITY) col.key.toInt() else 0,
                        if (by == IssueRules.GroupBy.LABEL && col.key != IssueRules.NO_LABEL) listOf(col.name) else emptyList())
                    adding = true
                }
            }
        }
    }

    if (display) DisplaySheet(view, onDismiss = { display = false }, onSimple = { display = false; actions.setStyle("simple") }) { actions.view(it) }

    editing?.let { id -> list.issues.firstOrNull { it.id == id } }?.let { i ->
        IssueEditor(i, list, byTaskId, actions, simple = simple, offline = offline, onDismiss = { editing = null },
            onOpenTask = { t -> editing = null; actions.openTask(t) },
            onHandOff = if (handing == null) ({ note -> editing = null; actions.handOff(i, note) }) else null,
        ) { fields ->
            editing = null
            if (fields.isNotEmpty()) actions.edit(i, fields)
        }
    }
    if (adding) {
        // Simple, alone or under Mine: for me (web/issues.ts quickAddHow); under Everyone the backlog.
        val forMe = simple || !team || view.who == IssueRules.Who.MINE
        IssueEditor(null, list, byTaskId, actions, simple = simple, offline = offline, onDismiss = { adding = false; draft = null }, onOpenTask = {},
            defaults = draft ?: IssueDefaults(
                status = if (forMe) "todo" else "backlog",
                assignee = if (forMe) list.me else null,
                group = validGroup?.takeUnless { it == "none" },
            ),
        ) { fields ->
            adding = false
            draft = null
            actions.add(fields)
        }
    }
}

/** One row of the simple list: a circle to tick, the title (struck through once ticked), the due date, the group
 *  (while all groups show) and who does it only when a to-do on screen is someone else's. */
@Composable
private fun SimpleIssueRow(i: Issue, list: IssueList, ticked: Boolean, showGroup: Boolean, others: Boolean, enabled: Boolean, onTick: () -> Unit, agentStatus: String?, onAgent: (() -> Unit)?, onClick: () -> Unit) {
    val p = LocalPalette.current
    val tickLabel = if (ticked) tr("Mark as not done") else tr("Mark as done")
    Row(Modifier.fillMaxWidth().background(p.surface).clickable(onClick = onClick).padding(start = 4.dp, end = 12.dp, top = 4.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(
            Modifier.size(44.dp).clickable(enabled = enabled, onClick = onTick).clearAndSetSemantics { contentDescription = tickLabel },
            contentAlignment = Alignment.Center,
        ) { StatusGlyph(if (ticked) "done" else "todo", size = 20) }
        Column(Modifier.weight(1f).padding(vertical = 6.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(
                i.text, color = if (ticked) p.inkFaint else p.ink, maxLines = 3, overflow = TextOverflow.Ellipsis,
                textDecoration = if (ticked) TextDecoration.LineThrough else null,
            )
            val g = if (showGroup) list.groups.firstOrNull { it.id == i.group } else null
            val due = if (ticked) null else i.due
            if (due != null || g != null || others) Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                due?.let { d ->
                    val (text, tone) = TodoRules.label(d)
                    Text(text, style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Medium, color = toneColor(tone))
                    if (!i.remind.isNullOrEmpty()) Icon(Icons.Filled.Notifications, tr("Reminders"), tint = toneColor(tone), modifier = Modifier.size(12.dp))
                }
                g?.let {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.size(6.dp).background(groupColor(it.color, p.inkFaint), CircleShape))
                        Text(it.name, style = MaterialTheme.typography.labelSmall, color = p.inkFaint, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = 3.dp))
                    }
                }
                if (others) Text(IssueRules.assigneeName(i.assignee, list.me, list.people), style = MaterialTheme.typography.labelSmall, color = p.inkMuted, maxLines = 1)
            }
        }
        if (onAgent != null) IconButton(onClick = onAgent) {
            if (i.agentTask == null) Icon(Icons.Filled.PlayArrow, tr("Let an agent do it"))
            else Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Icon(Icons.Filled.PlayArrow, tr("Open the agent's chat"), tint = p.live)
                Text(agentStatus ?: tr("Chat"), style = MaterialTheme.typography.labelSmall, maxLines = 1)
            }
        }
    }
}

/** Display (Linear's Display options on the phone, web/issues.ts): Grouping (the list's sections) and Ordering with
 *  its direction. No board on a phone, like Linear's app. Kept on this phone. */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
private fun DisplaySheet(view: Store.IssueView, onDismiss: () -> Unit, onSimple: () -> Unit, onChange: (Store.IssueView) -> Unit) {
    val p = LocalPalette.current
    val head: @Composable (String) -> Unit = { Text(it, style = MaterialTheme.typography.labelLarge, color = p.inkMuted, modifier = Modifier.padding(top = 12.dp, bottom = 6.dp)) }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = p.bg) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, bottom = 24.dp)) {
            Text(tr("Display"), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, color = p.ink)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                FilterChip(!view.board, { onChange(view.copy(board = false)) }, { Text(tr("List")) })
                FilterChip(view.board, { onChange(view.copy(board = true)) }, { Text(tr("Board")) })
            }
            head(tr("Grouping"))
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                IssueRules.GroupBy.forLayout(view.board).forEach { g ->
                    FilterChip(selected = view.groupBy == g, onClick = { onChange(if (view.board) view.copy(boardGrouping = g) else view.copy(listGrouping = g)) }, label = { Text(g.label) })
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.weight(1f)) { head(tr("Ordering")) }
                if (view.order.hasDirection) TextButton(onClick = { onChange(view.copy(desc = !view.desc)) }) {
                    Icon(if (view.desc) Icons.Filled.KeyboardArrowUp else Icons.Filled.KeyboardArrowDown, null, tint = p.inkMuted, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(4.dp))
                    Text(if (view.desc) tr("Descending") else tr("Ascending"), color = p.ink)
                }
            }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                IssueRules.OrderBy.entries.forEach { o ->
                    FilterChip(selected = view.order == o, onClick = { onChange(view.copy(order = o)) }, label = { Text(o.label) })
                }
            }
            head(tr("Display properties"))
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                mapOf("priority" to tr("Priority"), "status" to tr("Status"), "labels" to tr("Labels"), "due" to tr("Due date"),
                    "group" to tr("Group"), "assignee" to tr("Who does it"), "task" to tr("Chat")).forEach { (id, label) ->
                    FilterChip(id !in view.hidden, { onChange(view.copy(hidden = if (id in view.hidden) view.hidden - id else view.hidden + id)) }, { Text(label) })
                }
            }
            val default = Store.IssueView(who = view.who, board = view.board)
            if (view != default) {
                TextButton(onClick = { onChange(default) }, modifier = Modifier.padding(top = 8.dp)) {
                    Text(tr("Reset to default"), color = p.inkMuted)
                }
            }
            HorizontalDivider(color = p.line, modifier = Modifier.padding(top = 8.dp))
            TextButton(onClick = onSimple, modifier = Modifier.padding(top = 4.dp)) { Text(tr("Simple checklist"), color = p.ink) }
        }
    }
}

/** The small mark in front of a group's name: its status or priority glyph, a group's color. */
@Composable
private fun GroupGlyph(by: IssueRules.GroupBy, key: String, list: IssueList) {
    when (by) {
        IssueRules.GroupBy.STATUS -> StatusGlyph(key)
        IssueRules.GroupBy.WHO -> when (key) {
            "DONE" -> StatusGlyph("done")
            "BACKLOG" -> StatusGlyph("backlog")
            else -> Icon(Icons.Filled.Person, null, tint = LocalPalette.current.inkMuted, modifier = Modifier.size(14.dp))
        }
        IssueRules.GroupBy.PRIORITY -> PriorityGlyph(key.toIntOrNull() ?: 0)
        IssueRules.GroupBy.GROUP -> Box(Modifier.size(8.dp).background(groupColor(list.groups.firstOrNull { it.id == key }?.color.orEmpty(), LocalPalette.current.inkFaint), CircleShape))
        IssueRules.GroupBy.LABEL -> if (key != IssueRules.NO_LABEL) Box(Modifier.size(8.dp).background(groupColor(list.labels.firstOrNull { it.name.lowercase() == key }?.color.orEmpty(), LocalPalette.current.inkFaint), CircleShape))
        else -> {}
    }
}

@Composable
private fun Empty(text: String) {
    Box(Modifier.fillMaxWidth().padding(vertical = 48.dp), contentAlignment = Alignment.Center) { Text(text, color = LocalPalette.current.inkFaint) }
}

/** A row that a swipe to the right marks done (or opens again when it is closed). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun IssueSwipeRow(i: Issue, list: IssueList, hidden: Set<String>, enabled: Boolean, onDone: () -> Unit, onReopen: () -> Unit, onStatus: (String) -> Unit, onClick: () -> Unit) {
    val p = LocalPalette.current
    val closed = IssueRules.closed(i)
    val state = rememberSwipeToDismissBoxState(confirmValueChange = { v ->
        if (v == SwipeToDismissBoxValue.StartToEnd) { if (closed) onReopen() else onDone() }
        // The row stays: the list moves it when its status changes.
        false
    })
    SwipeToDismissBox(
        state = state,
        enableDismissFromStartToEnd = enabled,
        enableDismissFromEndToStart = false,
        backgroundContent = {
            Row(Modifier.fillMaxSize().background(if (closed) p.surfaceStrong else p.live).padding(horizontal = 20.dp), verticalAlignment = Alignment.CenterVertically) {
                // onInk, not white: the live green is light in dark mode, where white vanished on it.
                Icon(if (closed) Icons.Filled.Refresh else Icons.Filled.Check, null, tint = if (closed) p.ink else p.onInk)
                Text(if (closed) tr("Open again") else tr("Done"), color = if (closed) p.ink else p.onInk, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(start = 8.dp))
            }
        },
    ) {
        IssueRow(i, list, hidden = hidden, onStatus = if (enabled) onStatus else null, onClick = onClick)
    }
}

/** One issue: its status circle (a tap picks the status, like Linear's phone app; the web's row has the same circle),
 *  then the title; below the priority (when set), key, who does it, the due date, labels and group. */
@Composable
fun IssueRow(i: Issue, list: IssueList, hidden: Set<String> = emptySet(), onStatus: ((String) -> Unit)? = null, onClick: () -> Unit) {
    val p = LocalPalette.current
    val closed = IssueRules.closed(i)
    var picking by remember { mutableStateOf(false) }
    val showStatus = "status" !in hidden
    Row(Modifier.fillMaxWidth().background(p.surface).clickable(onClick = onClick).padding(horizontal = 4.dp, vertical = 2.dp), verticalAlignment = Alignment.Top) {
        if (showStatus) {
            // A 44 dp target around the 18 dp circle.
            Box(
                Modifier.size(44.dp).then(if (onStatus != null) Modifier.clickable(onClickLabel = tr("Status")) { picking = true } else Modifier),
                contentAlignment = Alignment.Center,
            ) {
                StatusGlyph(i.status, size = 18)
                DropdownMenu(expanded = picking, onDismissRequest = { picking = false }) {
                    IssueRules.STATUSES.forEach { s ->
                        DropdownMenuItem(
                            text = { Text(IssueRules.name(s), fontWeight = if (s == i.status) FontWeight.SemiBold else null) },
                            leadingIcon = { StatusGlyph(s, size = 16) },
                            onClick = { picking = false; if (s != i.status) onStatus?.invoke(s) },
                        )
                    }
                }
            }
            Spacer(Modifier.width(4.dp))
        }
        Column(Modifier.weight(1f).padding(start = if (showStatus) 0.dp else 8.dp, top = 10.dp, end = 12.dp, bottom = 10.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Row(verticalAlignment = Alignment.Top) {
                Text(
                    i.text, color = if (closed) p.inkFaint else p.ink, maxLines = 3, overflow = TextOverflow.Ellipsis,
                    textDecoration = if (i.status == "canceled") TextDecoration.LineThrough else null,
                )
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                // The priority only when one is set (the web's cards do the same); then Linear's key.
                if (i.priority > 0 && "priority" !in hidden) PriorityGlyph(i.priority)
                if ("task" !in hidden && (i.agentTask != null || i.taskId != null)) Text(tr("Chat"), style = MaterialTheme.typography.labelSmall)
                Text(i.key, style = MaterialTheme.typography.labelSmall, color = p.inkFaint, maxLines = 1)
                if ("assignee" !in hidden && (i.assignee != null || list.people.size > 1))
                    Text(IssueRules.assigneeName(i.assignee, list.me, list.people), style = MaterialTheme.typography.labelSmall, color = p.inkMuted)
                if (!closed && "due" !in hidden) i.due?.let { d ->
                    val (text, tone) = TodoRules.label(d)
                    Text(text, style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Medium, color = toneColor(tone))
                    if (!i.remind.isNullOrEmpty()) Icon(Icons.Filled.Notifications, tr("Reminders"), tint = toneColor(tone), modifier = Modifier.size(12.dp))
                }
                if ("labels" !in hidden) i.labels.take(3).forEach { l ->
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.size(6.dp).background(groupColor(list.labels.firstOrNull { it.name == l }?.color.orEmpty(), p.inkFaint), CircleShape))
                        Text(l, style = MaterialTheme.typography.labelSmall, color = p.inkFaint, maxLines = 1, modifier = Modifier.padding(start = 3.dp))
                    }
                }
                if ("group" !in hidden) list.groups.firstOrNull { it.id == i.group }?.let { g ->
                    Text(g.name, style = MaterialTheme.typography.labelSmall, color = p.inkFaint, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
        }
    }
}

/** The web's status icons: dashed circle (backlog), circle (todo), half (in progress), three quarters (in review),
 *  filled with a tick (done), crossed (canceled). */
@Composable
fun StatusGlyph(status: String, size: Int = 14) {
    val p = LocalPalette.current
    val dark = p.bg.red < 0.5f
    val color = when (status) {
        "progress" -> if (dark) Color(0xFFF59E0B) else Color(0xFFB45309)
        "review" -> if (dark) Color(0xFF60A5FA) else Color(0xFF2563EB)
        "done" -> if (dark) Color(0xFF4ADE80) else Color(0xFF16A34A)
        else -> p.inkFaint
    }
    Canvas(Modifier.size(size.dp).semantics { contentDescription = IssueRules.name(status) }) {
        val r = this.size.minDimension / 2
        val w = r * 0.22f
        val c = Offset(r, r)
        when (status) {
            "backlog" -> drawCircle(color, r - w / 2, c, style = Stroke(w, pathEffect = PathEffect.dashPathEffect(floatArrayOf(r * 0.45f, r * 0.35f))))
            "done" -> {
                drawCircle(color, r, c)
                val s = Stroke(w * 1.1f)
                // The tick in the page's colour, cut out like iOS's checkmark.circle.fill: white vanished on the light dark-mode green.
                drawLine(p.bg, Offset(r * 0.55f, r * 1.02f), Offset(r * 0.88f, r * 1.35f), s.width)
                drawLine(p.bg, Offset(r * 0.88f, r * 1.35f), Offset(r * 1.45f, r * 0.7f), s.width)
            }
            "canceled" -> {
                drawCircle(color, r, c)
                drawLine(p.bg, Offset(r * 0.62f, r * 0.62f), Offset(r * 1.38f, r * 1.38f), w * 1.1f)
                drawLine(p.bg, Offset(r * 1.38f, r * 0.62f), Offset(r * 0.62f, r * 1.38f), w * 1.1f)
            }
            else -> {
                drawCircle(color, r - w / 2, c, style = Stroke(w))
                val sweep = when (status) { "progress" -> 180f; "review" -> 270f; else -> 0f }
                if (sweep > 0) {
                    val inner = r * 0.55f
                    drawArc(color, -90f, sweep, useCenter = true, topLeft = Offset(r - inner, r - inner), size = Size(inner * 2, inner * 2))
                }
            }
        }
    }
}

/** The web's priority icons: a red "!" square (urgent), three bars filled by priority, three short dashes (none). */
@Composable
fun PriorityGlyph(priority: Int) {
    val p = LocalPalette.current
    val desc = IssueRules.priorityName(priority)
    Canvas(Modifier.size(14.dp).semantics { contentDescription = desc }) {
        val s = size.minDimension
        when (priority) {
            1 -> {
                drawRoundRect(p.danger, size = Size(s, s), cornerRadius = androidx.compose.ui.geometry.CornerRadius(s * 0.2f))
                // The "!" in the page's colour (iOS exclamationmark.square.fill): white was faint on the light dark-mode red.
                drawLine(p.bg, Offset(s / 2, s * 0.22f), Offset(s / 2, s * 0.6f), s * 0.14f)
                drawCircle(p.bg, s * 0.08f, Offset(s / 2, s * 0.77f))
            }
            2, 3, 4 -> {
                val filled = 5 - priority  // high 3, medium 2, low 1
                val bw = s * 0.22f
                for (n in 0 until 3) {
                    val h = s * (0.4f + 0.3f * n)
                    drawRoundRect(if (n < filled) p.inkMuted else p.line, topLeft = Offset(n * (bw + s * 0.17f), s - h), size = Size(bw, h), cornerRadius = androidx.compose.ui.geometry.CornerRadius(bw * 0.3f))
                }
            }
            // None: three short dashes, like the web and the iPhone (a lone dash read as "minus").
            else -> for (n in 0 until 3) {
                val x = s * (0.12f + 0.3f * n)
                drawLine(p.inkFaint, Offset(x, s / 2), Offset(x + s * 0.16f, s / 2), s * 0.12f, cap = androidx.compose.ui.graphics.StrokeCap.Round)
            }
        }
    }
}

/** What a new issue starts with. */
class IssueDefaults(val status: String, val assignee: String?, val group: String?, val priority: Int = 0, val labels: List<String> = emptyList())

/**
 * A to-do's page (full screen): title, notes, status, priority, who does it, group, due date and labels (the simple
 * style: no status, priority or labels, and who does it only with several people, web/Issues.tsx); the chat a done
 * card's to-do came from. `issue` null: a new one (without group and labels a small model files and labels it, like
 * the web's quick add).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun IssueEditor(
    issue: Issue?,
    list: IssueList,
    byTaskId: Map<String, TaskItem>,
    actions: IssueActions,
    simple: Boolean,
    offline: Boolean,
    onDismiss: () -> Unit,
    onOpenTask: (String) -> Unit,
    /** "Let an agent do it" (changed notes go along); null: not now (one is being handed over). */
    onHandOff: ((note: String?) -> Unit)? = null,
    defaults: IssueDefaults? = null,
    onSave: (Map<String, Any?>) -> Unit,
) {
    val p = LocalPalette.current
    var text by remember { mutableStateOf(issue?.text.orEmpty()) }
    var notes by remember { mutableStateOf(issue?.notes.orEmpty()) }
    var status by remember { mutableStateOf(issue?.status ?: defaults?.status ?: "backlog") }
    var priority by remember { mutableStateOf(issue?.priority ?: defaults?.priority ?: 0) }
    var assignee by remember { mutableStateOf(issue?.assignee ?: defaults?.assignee) }
    var group by remember { mutableStateOf(issue?.group ?: defaults?.group) }
    var labels by remember { mutableStateOf((issue?.labels ?: defaults?.labels).orEmpty().toSet()) }
    var due by remember { mutableStateOf(issue?.due) }
    var remind by remember { mutableStateOf(issue?.remind.orEmpty().toSet()) }
    val from = issue?.taskId
    // Archived tasks may be absent from the active list.
    val agent = issue?.agentTask
    var newGroup by remember { mutableStateOf(false) }
    var newTag by remember { mutableStateOf(false) }
    if (newGroup) NewGroupDialog(tr("Name"), onDismiss = { newGroup = false }) { name ->
        newGroup = false
        actions.newGroup(name) { group = it }
    }
    if (newTag) NameColorDialog(tr("Make the tag"), "", null, { newTag = false }, null, withColor = false) { name, _ ->
        labels = labels + (list.labels.find { it.name.equals(name, true) }?.name ?: name)
        newTag = false
    }

    fun save() {
        if (issue == null) {
            onSave(IssueRules.newIssueBody(text, notes, status, priority, assignee, group, labels.toList().sorted(), due, TodoRules.remindBody(due, remind)))
            return
        }
        val fields = buildMap<String, Any?> {
            put("title", text.trim())
            put("notes", notes)
            put("status", status)
            put("priority", priority)
            put("assignee", assignee)
            put("group", group)
            put("labels", labels.toList().sorted())
            put("due", due)
            put("remind", TodoRules.remindBody(due, remind))
        }
        val previous = IssueRules.previousFields(issue, fields.keys)
        onSave(fields.filter { (key, value) -> previous[key] != value })
    }

    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Scaffold(
            containerColor = p.bg,
            topBar = {
                TopAppBar(
                    title = { Text(if (issue == null) tr("New to-do") else tr("To-do"), fontWeight = FontWeight.SemiBold) },
                    navigationIcon = { IconButton(onClick = onDismiss) { Icon(Icons.Filled.Close, tr("Cancel")) } },
                    actions = {
                        TextButton(enabled = text.isNotBlank() && !offline, onClick = ::save) {
                            Text(if (issue == null) tr("Add") else tr("Save"), fontWeight = FontWeight.SemiBold)
                        }
                    },
                    colors = TopAppBarDefaults.topAppBarColors(containerColor = p.bg),
                )
            },
        ) { pad ->
            Column(Modifier.padding(pad).fillMaxSize().imePadding().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                OutlinedTextField(
                    value = text, onValueChange = { text = it.replace("\n", " ") }, label = { Text(if (issue == null) tr("What needs doing") else tr("Title")) },
                    modifier = Modifier.fillMaxWidth(), keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                )
                OutlinedTextField(value = notes, onValueChange = { notes = it }, label = { Text(tr("Notes")) }, modifier = Modifier.fillMaxWidth(), minLines = 3)
                if (issue == null && group == null && labels.isEmpty()) Text(tr("Without a group or tags, we sort and tag it for you."), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)

                if (!simple) {
                    Picker(tr("Status"), IssueRules.name(status), { StatusGlyph(status) }, IssueRules.STATUSES.map { s -> Choice(IssueRules.name(s), { StatusGlyph(s) }) { status = s } })
                    Picker(tr("Priority"), IssueRules.priorityName(priority), { PriorityGlyph(priority) }, (0..4).map { n -> Choice(IssueRules.priorityName(n), { PriorityGlyph(n) }) { priority = n } })
                }
                // Who does it: with several people, or when someone else does it (web/Issues.tsx).
                if (!simple || IssueRules.whoShown(list.people.size) || (!assignee.isNullOrEmpty() && assignee != list.me)) {
                    val who = buildList {
                        add(Choice(tr("Nobody yet")) { assignee = null })
                        add(Choice(tr("You")) { assignee = list.me; if (status == "backlog") status = "todo" })
                        list.people.filter { it.id != list.me }.forEach { person -> add(Choice(person.name) { assignee = person.id }) }
                    }
                    Picker(tr("Who does it"), IssueRules.assigneeName(assignee, list.me, list.people), null, who)
                }
                Picker(tr("Group"), list.groups.firstOrNull { it.id == group }?.name ?: tr("None"), null,
                    listOf(Choice(tr("None")) { group = null }) + list.groups.map { g -> Choice(g.name, { Box(Modifier.size(8.dp).background(groupColor(g.color, p.inkFaint), CircleShape)) }) { group = g.id } } + Choice(tr("New group…")) { newGroup = true })
                DueAndReminders(due, { due = it }, remind) { remind = it }

                val allLabels = (list.labels.map { it.name } + labels).distinct()
                if (!simple) {
                    Text(tr("Tags"), style = MaterialTheme.typography.labelLarge, color = p.inkMuted)
                    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        FilterChip(selected = false, enabled = !offline && labels.size < 12, onClick = { newTag = true }, label = { Text(tr("New tag")) })
                        allLabels.forEach { l ->
                            val on = l in labels
                            FilterChip(
                                selected = on, enabled = on || labels.size < 12, onClick = { labels = if (on) labels - l else labels + l }, label = { Text(l) },
                                leadingIcon = { Box(Modifier.size(8.dp).background(groupColor(list.labels.firstOrNull { it.name == l }?.color.orEmpty(), p.inkFaint), CircleShape)) },
                            )
                        }
                    }
                }

                if (issue != null && agent != null) {
                    HorizontalDivider(color = p.line)
                    TextButton(onClick = { onOpenTask(agent) }) { Text(tr("Open the agent's chat")) }
                } else if (issue != null && !IssueRules.closed(issue)) {
                    HorizontalDivider(color = p.line)
                    TextButton(enabled = onHandOff != null && !offline, onClick = { onHandOff?.invoke(notes.takeIf { it.trim() != issue.notes.orEmpty().trim() && it.isNotBlank() }) }) {
                        Icon(Icons.Filled.PlayArrow, null, Modifier.size(18.dp).padding(end = 4.dp))
                        Text(tr("Let an agent do it"))
                    }
                    Text(tr("A new chat does this to-do and ticks it when done."), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                }
                if (issue != null && from != null && from != agent) {
                    HorizontalDivider(color = p.line)
                    TextButton(onClick = { onOpenTask(from) }) { Text(tr("Open the chat it came from")) }
                }
                if (issue != null) {
                    val uri = androidx.compose.ui.platform.LocalUriHandler.current
                    val source = issue.ext
                    source?.url?.takeIf { it.startsWith("https://") }?.let { url ->
                        TextButton(onClick = { runCatching { uri.openUri(url) } }) {
                            Text(if (source.github != null) tr("Open on GitHub") else if (source.linear != null) tr("Open in Linear") else tr("Open where it came from"))
                        }
                    }
                    if (issue.activity.isNotEmpty()) Text(tr("Activity"), style = MaterialTheme.typography.titleSmall)
                    issue.activity.asReversed().forEach { item ->
                        val who = list.people.find { it.id == item.by }?.name ?: item.by
                        val whenText = java.text.DateFormat.getDateTimeInstance(3, 3).format(java.util.Date(item.at.toLong()))
                        Text("$who · $whenText\n${item.text}", style = MaterialTheme.typography.bodySmall)
                    }
                    TextButton(enabled = !offline, onClick = { onDismiss(); actions.delete(issue) }) { Text(tr("Delete"), color = p.danger) }
                }
                Spacer(Modifier.height(24.dp))
            }
        }
    }
}

private class Choice(val label: String, val icon: (@Composable () -> Unit)? = null, val pick: () -> Unit)

/** A labelled field that opens a menu of choices. */
@Composable
private fun Picker(label: String, value: String, icon: (@Composable () -> Unit)?, choices: List<Choice>) {
    val p = LocalPalette.current
    var open by remember { mutableStateOf(false) }
    Box {
        Row(
            Modifier.fillMaxWidth().clickable { open = true }.padding(vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(label, color = p.inkMuted, modifier = Modifier.width(120.dp))
            icon?.let { Box(Modifier.padding(end = 8.dp)) { it() } }
            Text(value, color = p.ink, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
            Icon(Icons.Filled.ArrowDropDown, null, tint = p.inkFaint)
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            choices.forEach { c ->
                DropdownMenuItem(text = { Text(c.label) }, leadingIcon = c.icon, onClick = { open = false; c.pick() })
            }
        }
    }
}


@Composable
internal fun NameColorDialog(title: String, initial: String, initialColor: String?, dismiss: () -> Unit,
                             remove: (() -> Unit)?, withColor: Boolean = true, save: (String, String?) -> Unit) {
    var name by remember { mutableStateOf(initial) }
    var color by remember { mutableStateOf(initialColor) }
    val p = LocalPalette.current
    androidx.compose.material3.AlertDialog(
        onDismissRequest = dismiss,
        title = { Text(title) },
        text = {
            Column {
                OutlinedTextField(name, { name = it.take(30) }, singleLine = true, label = { Text(tr("Name")) })
                if (withColor) Row(Modifier.padding(top = 12.dp).horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    listOf("#64748b", "#3b82f6", "#8b5cf6", "#ec4899", "#ef4444", "#f59e0b", "#16a34a", "#0d9488").forEach { c ->
                        Box(Modifier.size(32.dp).clip(CircleShape).background(groupColor(c, p.inkFaint)).clickable { color = c },
                            contentAlignment = Alignment.Center) {
                            if (color == c) Icon(Icons.Filled.Check, tr("Colour"), tint = androidx.compose.ui.graphics.Color.White)
                        }
                    }
                }
                if (remove != null) TextButton(onClick = remove) { Text(tr("Remove"), color = p.danger) }
            }
        },
        confirmButton = { TextButton(enabled = name.isNotBlank(), onClick = { save(name.trim(), color) }) { Text(tr("Save")) } },
        dismissButton = { TextButton(onClick = dismiss) { Text(tr("Cancel")) } },
    )
}

@Composable
private fun TagsDialog(tags: List<IssueLabel>, dismiss: () -> Unit, change: (IssueLabel?, String?, String?) -> Unit) {
    var editing by remember { mutableStateOf<IssueLabel?>(null) }
    val current = editing
    if (current != null) {
        val before = current.takeIf { it.name.isNotEmpty() }
        NameColorDialog(tr("Tags"), current.name, before?.color, { editing = null },
            before?.let { { change(it, null, null); dismiss() } }) { name, color -> change(before, name, color); dismiss() }
        return
    }
    androidx.compose.material3.AlertDialog(onDismissRequest = dismiss, title = { Text(tr("Manage tags")) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                tags.forEach { tag ->
                    TextButton(onClick = { editing = tag }) {
                        Box(Modifier.size(10.dp).background(groupColor(tag.color, LocalPalette.current.inkFaint), CircleShape))
                        Spacer(Modifier.width(8.dp))
                        Text(tag.name)
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = { editing = IssueLabel() }) { Text(tr("New tag")) } },
        dismissButton = { TextButton(onClick = dismiss) { Text(tr("Close")) } })
}

private data class IssueColumn(val key: String, val name: String, val rows: List<Issue>)
private data class IssueDrag(val id: String, val from: String)

@Composable
private fun Modifier.issueDrop(enabled: Boolean, move: (IssueDrag) -> Unit): Modifier {
    if (!enabled) return this
    val current by rememberUpdatedState(move)
    var over by remember { mutableStateOf(false) }
    val target = remember {
        object : DragAndDropTarget {
            override fun onEntered(event: DragAndDropEvent) { over = true }
            override fun onExited(event: DragAndDropEvent) { over = false }
            override fun onEnded(event: DragAndDropEvent) { over = false }
            override fun onDrop(event: DragAndDropEvent): Boolean {
                val drag = event.toAndroidDragEvent().localState as? IssueDrag ?: return false
                current(drag)
                return true
            }
        }
    }
    return then(if (over) Modifier.border(2.dp, LocalPalette.current.live, RoundedCornerShape(12.dp)) else Modifier)
        .dragAndDropTarget({ it.toAndroidDragEvent().localState is IssueDrag }, target)
}

@Composable
private fun AdvancedIssues(columns: List<IssueColumn>, list: IssueList, view: Store.IssueView, offline: Boolean,
                           doneMs: Double, older: Boolean, toggleOlder: () -> Unit, open: (Issue) -> Unit,
                           actions: IssueActions, add: (IssueColumn) -> Unit) {
    val by = view.groupBy
    val p = LocalPalette.current
    var folded by remember(view.board, by) {
        mutableStateOf(if (view.board) emptySet() else when (by) {
            IssueRules.GroupBy.WHO -> setOf("DONE")
            IssueRules.GroupBy.STATUS -> setOf("done", "canceled")
            else -> emptySet()
        })
    }
    val visible = columns.map { col -> col.copy(rows = col.rows.filter { older || IssueRules.recentEnough(it, windowMs = doneMs) }) }
    val missing = columns.sumOf { it.rows.size } - visible.sumOf { it.rows.size }
    val hasOlder = columns.any { col -> col.rows.any { !IssueRules.recentEnough(it, windowMs = doneMs) } }
    val context = androidx.compose.ui.platform.LocalContext.current
    fun move(drag: IssueDrag, col: IssueColumn, before: String?) {
        val issue = list.issues.find { it.id == drag.id } ?: return
        if (issue.id == before || offline) return
        if (drag.from == col.key && view.order != IssueRules.OrderBy.MANUAL) {
            android.widget.Toast.makeText(context, tr("To drag into your own order, pick Display › Ordering › Manual"), android.widget.Toast.LENGTH_SHORT).show()
            return
        }
        val fields = IssueRules.moveFields(issue, by, drag.from, col.key, col.name, list.me, col.rows, before, view.order)
        if (fields.isNotEmpty()) actions.edit(issue, fields)
    }
    fun androidx.compose.foundation.lazy.LazyListScope.section(col: IssueColumn) {
        val key = col.key
        if (by != IssueRules.GroupBy.NONE) item("header/$key") {
            Row(Modifier.fillMaxWidth().issueDrop(!offline) { move(it, col, null) }
                .clickable { folded = if (key in folded) folded - key else folded + key }.padding(horizontal = 16.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Icon(if (key in folded) Icons.Filled.KeyboardArrowRight else Icons.Filled.KeyboardArrowDown, null, Modifier.size(16.dp))
                GroupGlyph(by, key, list)
                Text(col.name, Modifier.weight(1f), style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
                Text(col.rows.size.toString(), color = p.inkFaint, style = MaterialTheme.typography.labelLarge)
                if (!offline) IconButton(onClick = { add(col) }) { Icon(Icons.Filled.Add, tr("Add to {name}", "name" to col.name)) }
            }
        }
        if (key !in folded) {
            items(col.rows, key = { "row/$key/${it.id}" }) { issue ->
                Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp)
                    .issueDrop(!offline) { move(it, col, issue.id) }.clip(RoundedCornerShape(12.dp))
                    .background(p.surface).border(0.5.dp, p.line, RoundedCornerShape(12.dp)), verticalAlignment = Alignment.CenterVertically) {
                    if (!offline) Icon(Icons.AutoMirrored.Filled.List, tr("Drag to move"), Modifier
                        .dragAndDropSource { DragAndDropTransferData(ClipData.newPlainText("", ""), localState = IssueDrag(issue.id, key)) }
                        .padding(8.dp).size(18.dp), tint = p.inkFaint)
                    IssueSwipeRow(issue, list, view.hidden, !offline, { actions.done(issue) },
                        { actions.edit(issue, mapOf("status" to "todo")) },
                        onStatus = { s -> if (s == "done") actions.done(issue) else actions.edit(issue, mapOf("status" to s)) }) { open(issue) }
                }
            }
            item("end/$key") { Spacer(Modifier.fillMaxWidth().height(22.dp).issueDrop(!offline) { move(it, col, null) }) }
        }
    }
    Column(Modifier.fillMaxSize()) {
        if (hasOlder) TextButton(onClick = toggleOlder) { Text(if (older) tr("Hide older") else tr("Show {n} older", "n" to missing)) }
        if (visible.isEmpty()) Empty(tr("Nothing to do."))
        else if (view.board) {
            Row(Modifier.fillMaxSize().horizontalScroll(rememberScrollState())) {
                visible.forEach { col ->
                    LazyColumn(Modifier.width(326.dp)) { section(col); item { Spacer(Modifier.height(88.dp)) } }
                }
            }
        } else LazyColumn(Modifier.fillMaxSize()) {
            visible.forEach { section(it) }
            item { Spacer(Modifier.height(88.dp)) }
        }
    }
}
