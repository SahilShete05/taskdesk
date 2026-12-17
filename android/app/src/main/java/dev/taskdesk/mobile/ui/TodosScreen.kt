package dev.taskdesk.mobile.ui

import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import dev.taskdesk.mobile.tr
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TimePicker
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.platform.LocalContext
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.TodoRules
import dev.taskdesk.mobile.api.TodoGroup
import java.time.Instant
import java.time.ZoneOffset
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults

/** What the To-dos page does. `save`: null id = a new to-do. */
class TodoActions(
    /** `remind`: the reminder steps, minutes before the due time. */
    val save: (id: String?, text: String, notes: String?, group: String?, due: String?, remind: List<Int>) -> Unit,
    val tick: (TodoRules.Entry) -> Unit,
    val delete: (String) -> Unit,
    val openTask: (String) -> Unit,
    /** A tap on a row under Done: it is open again. */
    val untick: (TodoRules.Done) -> Unit = {},
    /** A new group by name; `made` gets it (null when it failed). */
    val addGroup: (name: String, made: (TodoGroup?) -> Unit) -> Unit = { _, _ -> },
    /** Removes a group; its to-dos stay, without a group. */
    val editGroup: (TodoGroup, String, String) -> Unit,
    val removeGroup: (String) -> Unit = {},
    /** "Let an agent do it": a new task does the to-do (`note`: the person's own text along with it) and opens. */
    val handOff: (TodoRules.Entry, String?) -> Unit = { _, _ -> },
)

/** The to-do list (docs/todos.md): own to-dos and the open to-dos of done cards by due date, group chips to filter. */
/** Layout-coupled loading skeleton for To-dos: section heads + round tick checkbox + title + due/group meta. */
@Composable
private fun TodoListSkeleton() {
    val p = LocalPalette.current
    Column(Modifier.fillMaxWidth().padding(top = 8.dp)) {
        listOf(3, 2).forEachIndexed { sec, count ->
            Box(Modifier.padding(start = 16.dp, top = if (sec == 0) 8.dp else 16.dp, bottom = 6.dp)) {
                Skeleton(width = if (sec == 0) 76.dp else 94.dp, height = 12.dp, radius = 4.dp)
            }
            SkeletonRows(count, leading = SkeletonLeading.CHECK, trailing = SkeletonTrailing.VALUE, divided = true)
            if (sec == 0) HorizontalDivider(color = p.line, modifier = Modifier.padding(start = 52.dp))
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TodosScreen(
    entries: List<TodoRules.Entry>,
    groups: List<TodoGroup>,
    offline: Boolean,
    error: String?,
    actions: TodoActions,
    /** The status of the task an agent does a to-do in (null: not in the list), for "Open the agent's chat". */
    agentStatus: (String) -> String? = { null },
    /** The to-do being handed to an agent right now (its key). */
    handing: String? = null,
    /** The ticked to-dos for a group filter (null: All), for the folded Done section. */
    done: (String?) -> List<TodoRules.Done> = { emptyList() },
    /** The first list has not answered yet: loading rows instead of "Nothing to do." */
    loading: Boolean = false,
) {
    val p = LocalPalette.current
    var filter by rememberSaveable { mutableStateOf<String?>(null) }
    // Folded bucket heads, kept on this device (the iPhone's `foldedBuckets`).
    val prefs = LocalContext.current.getSharedPreferences("todos", android.content.Context.MODE_PRIVATE)
    var folded by remember { mutableStateOf(prefs.getStringSet("folded", emptySet()).orEmpty().toSet()) }
    fun fold(b: String) { folded = if (b in folded) folded - b else folded + b; prefs.edit().putStringSet("folded", folded).apply() }
    // By due date (default) or by priority (web/todos.ts `todos:by`), on this device.
    var byPrio by remember { mutableStateOf(prefs.getString("by", "due") == "priority") }
    var showDone by rememberSaveable { mutableStateOf(false) }
    var newGroup by remember { mutableStateOf(false) }
    var removing by remember { mutableStateOf<TodoGroup?>(null) }
    var editing by remember { mutableStateOf<TodoRules.Entry?>(null) }
    var adding by remember { mutableStateOf(false) }
    Scaffold(
        containerColor = p.bg,
        topBar = { TopAppBar(title = { Text(tr("To-dos"), fontWeight = FontWeight.SemiBold) }, colors = TopAppBarDefaults.topAppBarColors(containerColor = p.bg)) },
        floatingActionButton = { if (!offline) FloatingActionButton(onClick = { adding = true }, containerColor = p.ink, contentColor = p.onInk) { Icon(Icons.Filled.Add, tr("New to-do")) } },
    ) { pad ->
        Column(Modifier.padding(pad).fillMaxSize()) {
            // All, each group (a long press removes it) and + for a new one.
            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                FilterChip(selected = filter == null, onClick = { filter = null }, label = { Text(tr("All")) })
                groups.forEach { g -> GroupChip(g, filter == g.id, onClick = { filter = if (filter == g.id) null else g.id }, onLongClick = if (offline) null else ({ removing = g })) }
                if (!offline) FilterChip(selected = false, onClick = { newGroup = true }, label = { Icon(Icons.Filled.Add, tr("New group"), Modifier.size(16.dp)) })
            }
            if (offline) Text(tr("Offline · view only"), color = p.inkFaint, style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp))
            if (error != null) Text(error, color = p.danger, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp))
            val shown = entries.filter { filter == null || it.group == filter }
            val doneRows = done(filter)
            if (shown.isEmpty() && doneRows.isEmpty() && loading) { TodoListSkeleton(); return@Column }
            if (shown.isEmpty() && doneRows.isEmpty()) {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { Text(tr("Nothing to do."), color = p.inkFaint) }
                return@Column
            }
            if (shown.isNotEmpty()) {
                SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp)) {
                    listOf(false, true).forEachIndexed { n, prio ->
                        SegmentedButton(
                            selected = byPrio == prio, onClick = { byPrio = prio; prefs.edit().putString("by", if (prio) "priority" else "due").apply() },
                            shape = SegmentedButtonDefaults.itemShape(n, 2), icon = {},
                        ) { Text(if (prio) tr("By priority") else tr("By due date"), maxLines = 1, style = MaterialTheme.typography.labelMedium) }
                    }
                }
            }
            val byBucket = shown.groupBy { if (byPrio) TodoRules.prioBucket(it.priority) else TodoRules.bucket(it.due) }
            LazyColumn(Modifier.fillMaxSize()) {
                (if (byPrio) TodoRules.PRIO_BUCKETS else TodoRules.BUCKETS).forEach { b ->
                    val rows = byBucket[b] ?: return@forEach
                    val isFolded = b in folded
                    item(key = "h-$b") {
                        // A tap folds the bucket; folded, it shows its count (the iPhone's heads).
                        Row(Modifier.fillMaxWidth().clickable { fold(b) }.padding(start = 12.dp, top = 12.dp, bottom = 4.dp, end = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                            val tint = if (b == "Overdue" || b == "Urgent") p.danger else p.inkFaint
                            Icon(if (isFolded) Icons.Filled.KeyboardArrowRight else Icons.Filled.KeyboardArrowDown, if (isFolded) tr("Unfold") else tr("Fold"), tint = tint, modifier = Modifier.size(18.dp))
                            Text(TodoRules.bucketName(b), style = MaterialTheme.typography.labelMedium, color = tint, modifier = Modifier.padding(start = 4.dp))
                            if (isFolded) Text("${rows.size}", style = MaterialTheme.typography.labelMedium, color = tint, modifier = Modifier.padding(start = 6.dp))
                        }
                    }
                    if (!isFolded) items(rows, key = { it.key }) { e ->
                        TodoRow(e, groups.firstOrNull { it.id == e.group }, enabled = !offline, onTick = { actions.tick(e) }) {
                            if (e.ownId != null) editing = e else e.taskId?.let(actions.openTask)
                        }
                        HorizontalDivider(color = p.line, modifier = Modifier.padding(start = 52.dp))
                    }
                }
                if (doneRows.isNotEmpty()) {
                    item(key = "h-done") {
                        Row(Modifier.fillMaxWidth().clickable { showDone = !showDone }.padding(start = 16.dp, top = 16.dp, bottom = 4.dp, end = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(tr("Done") + " ${doneRows.size}", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold, color = p.inkFaint)
                            Icon(if (showDone) Icons.Filled.KeyboardArrowDown else Icons.Filled.KeyboardArrowRight, if (showDone) tr("Hide done to-dos") else tr("Show done to-dos"), tint = p.inkFaint, modifier = Modifier.size(18.dp))
                        }
                    }
                    if (showDone) items(doneRows, key = { "d-" + it.key }) { d ->
                        DoneRow(d, groups.firstOrNull { it.id == d.group }, enabled = !offline) { actions.untick(d) }
                        HorizontalDivider(color = p.line, modifier = Modifier.padding(start = 52.dp))
                    }
                }
            }
        }
    }
    if (newGroup) NewGroupDialog(tr("Name, e.g. Private"), onDismiss = { newGroup = false }) { n -> newGroup = false; actions.addGroup(n) { g -> if (g != null) filter = g.id } }
    removing?.let { g ->
        NameColorDialog(tr("Group"), g.name, g.color, { removing = null }, {
            removing = null
            if (filter == g.id) filter = null
            actions.removeGroup(g.id)
        }) { name, color ->
            removing = null
            actions.editGroup(g, name, color ?: g.color)
        }
    }
    if (adding) TodoEditor(null, groups, addGroup = actions.addGroup, onDismiss = { adding = false }, onDelete = null) { t, n, g, d, r -> adding = false; actions.save(null, t, n, g, d, r) }
    editing?.let { e ->
        // The agent's task while it is live (in the list, not archived): open it; else a new task can do the to-do.
        val agent = e.agentTask?.takeIf { agentStatus(it).let { s -> s != null && s != "archived" } }
        TodoEditor(
            e, groups, addGroup = actions.addGroup, onDismiss = { editing = null }, onDelete = { editing = null; e.ownId?.let(actions.delete) },
            onAgent = when {
                agent != null -> ({ _ -> editing = null; actions.openTask(agent) })
                offline || handing != null -> null
                else -> ({ note -> editing = null; actions.handOff(e, note) })
            },
            agentIsOpen = agent != null,
        ) { t, n, g, d, r ->
            editing = null; actions.save(e.ownId, t, n, g, d, r)
        }
    }
}

/** A group's chip: a tap filters, a long press offers to remove it. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun GroupChip(g: TodoGroup, on: Boolean, onClick: () -> Unit, onLongClick: (() -> Unit)?) {
    val p = LocalPalette.current
    val shape = RoundedCornerShape(8.dp)
    Row(
        Modifier.clip(shape).background(if (on) p.ink.copy(alpha = 0.1f) else Color.Transparent, shape).border(1.dp, if (on) p.ink.copy(alpha = 0.4f) else p.line, shape)
            .combinedClickable(onClick = onClick, onLongClick = onLongClick, onLongClickLabel = tr("Remove group"))
            .padding(horizontal = 12.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (on) Icon(Icons.Filled.Check, null, Modifier.size(16.dp).padding(end = 4.dp), tint = p.ink)
        Box(Modifier.size(7.dp).background(groupColor(g.color, p.inkFaint), CircleShape))
        Text(g.name, style = MaterialTheme.typography.labelLarge, color = p.ink, modifier = Modifier.padding(start = 6.dp))
    }
}

/** A name for a new group. */
@Composable
internal fun NewGroupDialog(hint: String, onDismiss: () -> Unit, onAdd: (String) -> Unit) {
    var name by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(tr("New group")) },
        text = { OutlinedTextField(value = name, onValueChange = { name = it }, placeholder = { Text(hint) }, singleLine = true, modifier = Modifier.fillMaxWidth()) },
        confirmButton = { TextButton(enabled = name.isNotBlank(), onClick = { onAdd(name.trim()) }) { Text(tr("Add")) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text(tr("Cancel")) } },
    )
}

/** A ticked to-do under Done: struck through; a tap makes it open again. */
@Composable
private fun DoneRow(d: TodoRules.Done, group: TodoGroup?, enabled: Boolean, onUntick: () -> Unit) {
    val p = LocalPalette.current
    Row(Modifier.fillMaxWidth().clickable(enabled = enabled, onClickLabel = tr("Not done"), onClick = onUntick).padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.Top) {
        TickMark(true)
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Text(d.text, color = p.inkFaint, textDecoration = androidx.compose.ui.text.style.TextDecoration.LineThrough, maxLines = 2, overflow = TextOverflow.Ellipsis)
            group?.let { Text(it.name, style = MaterialTheme.typography.labelSmall, color = p.inkFaint) }
        }
    }
}

@Composable
private fun TodoRow(e: TodoRules.Entry, group: TodoGroup?, enabled: Boolean, onTick: () -> Unit, onClick: () -> Unit) {
    val p = LocalPalette.current
    Row(Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.Top) {
        TickMark(false, Modifier.clickable(enabled = enabled, onClickLabel = tr("Mark as done"), onClick = onTick))
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(e.text, color = p.ink, maxLines = 3, overflow = TextOverflow.Ellipsis)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                // The priority, like the To-dos page's rows (urgent spelled out in red).
                if (e.priority > 0) Row(verticalAlignment = Alignment.CenterVertically) {
                    PriorityGlyph(e.priority)
                    if (e.priority == 1) Text(tr("Urgent"), style = MaterialTheme.typography.labelSmall, fontWeight = FontWeight.Medium, color = p.danger, modifier = Modifier.padding(start = 3.dp))
                }
                e.due?.let { d ->
                    val (text, tone) = TodoRules.label(d)
                    Text(text, style = MaterialTheme.typography.labelSmall, color = toneColor(tone))
                    // A bell when it has reminder steps (the iPhone's row).
                    if (e.remind.isNotEmpty()) Icon(Icons.Filled.Notifications, tr("Reminders"), tint = toneColor(tone), modifier = Modifier.size(12.dp))
                }
                group?.let { g ->
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.size(7.dp).background(groupColor(g.color, p.inkFaint), CircleShape))
                        Text(g.name, style = MaterialTheme.typography.labelSmall, color = p.inkFaint, modifier = Modifier.padding(start = 4.dp))
                    }
                }
                if (e.ownId == null && e.taskTitle != null) Text(e.taskTitle, style = MaterialTheme.typography.labelSmall, color = p.inkFaint, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

@Composable
internal fun toneColor(t: TodoRules.Tone): Color {
    val p = LocalPalette.current
    return when (t) {
        TodoRules.Tone.OVERDUE -> p.danger
        TodoRules.Tone.TODAY -> if (p.bg.luminance() < 0.5f) Color(0xFFF59E0B) else Color(0xFFB45309)
        TodoRules.Tone.SOON -> p.inkMuted
        TodoRules.Tone.LATER -> p.inkFaint
    }
}

private fun Color.luminance(): Float = 0.2126f * red + 0.7152f * green + 0.0722f * blue

/** A group's color (`#rrggbb` from the server), else the faint ink. */
fun groupColor(hex: String, fallback: Color): Color =
    runCatching { Color(android.graphics.Color.parseColor(if (hex.startsWith("#")) hex else "#$hex")) }.getOrDefault(fallback)

/** New or edit: text, notes, group, due date and reminders. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun TodoEditor(
    e: TodoRules.Entry?,
    groups: List<TodoGroup>,
    addGroup: (name: String, made: (TodoGroup?) -> Unit) -> Unit,
    onDismiss: () -> Unit,
    onDelete: (() -> Unit)?,
    /** "Let an agent do it" (changed notes go along), or open the agent's task when `agentIsOpen`; null hides it. */
    onAgent: ((note: String?) -> Unit)? = null,
    agentIsOpen: Boolean = false,
    onSave: (text: String, notes: String?, group: String?, due: String?, remind: List<Int>) -> Unit,
) {
    val p = LocalPalette.current
    var text by remember { mutableStateOf(e?.text.orEmpty()) }
    var notes by remember { mutableStateOf(e?.notes.orEmpty()) }
    var group by remember { mutableStateOf(e?.group) }
    var due by remember { mutableStateOf(e?.due) }
    var remind by remember { mutableStateOf(e?.remind.orEmpty().toSet()) }
    var newGroup by remember { mutableStateOf(false) }
    // A group made here shows at once, before the list loads again.
    var made by remember { mutableStateOf<List<TodoGroup>>(emptyList()) }
    val allGroups = groups + made.filter { m -> groups.none { it.id == m.id } }
    if (newGroup) NewGroupDialog(tr("Name"), onDismiss = { newGroup = false }) { n -> newGroup = false; addGroup(n) { g -> if (g != null) { made = made + g; group = g.id } } }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(if (e == null) tr("New to-do") else tr("To-do")) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedTextField(value = text, onValueChange = { text = it }, label = { Text(tr("To-do")) }, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(value = notes, onValueChange = { notes = it }, label = { Text(tr("Notes")) }, modifier = Modifier.fillMaxWidth(), minLines = 2)
                DueAndReminders(due, { due = it }, remind) { remind = it }
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    allGroups.forEach { g ->
                        FilterChip(selected = group == g.id, onClick = { group = if (group == g.id) null else g.id }, label = { Text(g.name) },
                            leadingIcon = if (group == g.id) ({ Icon(Icons.Filled.Check, null, Modifier.size(16.dp)) }) else null)
                    }
                    FilterChip(selected = false, onClick = { newGroup = true }, label = { Text(tr("New group…")) })
                }
                if (onAgent != null) {
                    TextButton(onClick = { onAgent(notes.takeIf { !agentIsOpen && e != null && e.ownId != null && it.trim() != e.notes.orEmpty().trim() && it.isNotBlank() }) }) {
                        if (!agentIsOpen) Icon(Icons.Filled.PlayArrow, null, Modifier.size(18.dp).padding(end = 4.dp))
                        Text(if (agentIsOpen) tr("Open the agent's chat") else tr("Let an agent do it"))
                    }
                    if (!agentIsOpen) Text(tr("A new chat does this to-do and ticks it when done."), style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                }
                if (onDelete != null) TextButton(onClick = onDelete) { Text(tr("Delete"), color = p.danger) }
            }
        },
        confirmButton = { TextButton(enabled = text.isNotBlank(), onClick = { onSave(text, notes.ifBlank { null }, group, due, TodoRules.remindBody(due, remind)) }) { Text(tr("Save")) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text(tr("Cancel")) } },
    )
}

/**
 * The due date (a day, optionally a time) and the reminder steps, as on the iPhone's editor: a notification at the due
 * time, and at each step picked (web/todos.ts `REMIND_STEPS`, server/todos.ts sends them). Used by both to-do editors.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
internal fun DueAndReminders(due: String?, onDue: (String?) -> Unit, remind: Set<Int>, onRemind: (Set<Int>) -> Unit) {
    val p = LocalPalette.current
    var pickDay by remember { mutableStateOf(false) }
    var pickTime by remember { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(Modifier.horizontalScroll(rememberScrollState())) {
            val today = java.time.LocalDate.now()
            val monday = today.with(java.time.temporal.TemporalAdjusters.next(java.time.DayOfWeek.MONDAY))
            listOf(tr("Today") to today, tr("Tomorrow") to today.plusDays(1), tr("Next Monday") to monday).forEach { (text, date) ->
                TextButton(onClick = { onDue(date.toString() + due.orEmpty().drop(10)) }) { Text(text) }
            }
        }
        Row(Modifier.horizontalScroll(rememberScrollState()), verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = { pickDay = true }) { Text(due?.let { tr("Due: {when}", "when" to TodoRules.label(it).first) } ?: tr("Add a due day")) }
            if (due != null) {
                TextButton(onClick = { pickTime = true }) { Text(if (TodoRules.hasTime(due)) tr("Change time") else tr("At a time")) }
                TextButton(onClick = { onDue(null) }) { Text(tr("Clear"), color = p.inkFaint) }
            }
        }
        if (due != null) {
            Text(if (TodoRules.hasTime(due)) tr("Due at this time.") else tr("Due that day at 9:00."), style = MaterialTheme.typography.bodySmall, color = p.inkFaint, modifier = Modifier.padding(start = 12.dp))
            Text(tr("Remind me"), style = MaterialTheme.typography.labelLarge, color = p.inkMuted, modifier = Modifier.padding(start = 12.dp, top = 6.dp))
            FlowRow(Modifier.padding(start = 12.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                // A step the web set that is not in the list shows too, so saving here never drops it.
                (TodoRules.STEPS.map { it.first } + remind).distinct().forEach { min ->
                    val on = min in remind
                    FilterChip(
                        selected = on, onClick = { onRemind(if (on) remind - min else remind + min) },
                        label = { Text(tr("{time} before", "time" to TodoRules.remindLabel(min))) },
                        leadingIcon = if (on) ({ Icon(Icons.Filled.Check, null, Modifier.size(16.dp)) }) else null,
                    )
                }
            }
            Text(tr("A notification at the due time, and at each step you pick."), style = MaterialTheme.typography.bodySmall, color = p.inkFaint, modifier = Modifier.padding(start = 12.dp))
        }
    }
    if (pickDay) {
        val start = due?.let(TodoRules::date)?.toLocalDate()?.atStartOfDay(ZoneOffset.UTC)?.toInstant()?.toEpochMilli()
        val state = rememberDatePickerState(initialSelectedDateMillis = start)
        DatePickerDialog(
            onDismissRequest = { pickDay = false },
            confirmButton = {
                TextButton(onClick = {
                    pickDay = false
                    state.selectedDateMillis?.let { ms ->
                        val day = Instant.ofEpochMilli(ms).atZone(ZoneOffset.UTC).toLocalDate()
                        // Keep a time the to-do already had.
                        val time = due?.takeIf(TodoRules::hasTime)?.substringAfter('T')
                        onDue(TodoRules.dayString(day) + (time?.let { "T$it" } ?: ""))
                    }
                }) { Text("OK") }
            },
            dismissButton = { TextButton(onClick = { pickDay = false }) { Text(tr("Cancel")) } },
        ) { DatePicker(state) }
    }
    if (pickTime && due != null) {
        val at = TodoRules.date(due)
        val state = rememberTimePickerState(initialHour = at?.hour ?: 9, initialMinute = at?.minute ?: 0)
        AlertDialog(
            onDismissRequest = { pickTime = false },
            title = { Text(tr("Due at")) },
            text = { TimePicker(state) },
            confirmButton = { TextButton(onClick = { pickTime = false; onDue(TodoRules.withTime(due, state.hour to state.minute)) }) { Text("OK") } },
            dismissButton = {
                Row {
                    if (TodoRules.hasTime(due)) TextButton(onClick = { pickTime = false; onDue(TodoRules.withTime(due, null)) }) { Text(tr("No time")) }
                    TextButton(onClick = { pickTime = false }) { Text(tr("Cancel")) }
                }
            },
        )
    }
}
