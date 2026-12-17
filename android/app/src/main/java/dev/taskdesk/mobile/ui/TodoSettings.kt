package dev.taskdesk.mobile.ui

import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.compose.runtime.collectAsState
import dev.taskdesk.mobile.R
import androidx.compose.ui.res.painterResource
import androidx.compose.foundation.Image
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.FileNames
import dev.taskdesk.mobile.IssueRules
import dev.taskdesk.mobile.SettingsTree
import dev.taskdesk.mobile.SettingsUndo
import dev.taskdesk.mobile.api.CsvPreview
import dev.taskdesk.mobile.api.GithubRepos
import dev.taskdesk.mobile.api.Issue
import dev.taskdesk.mobile.api.IssueGroup
import dev.taskdesk.mobile.api.IssueImportResult
import dev.taskdesk.mobile.api.IssueImportRun
import dev.taskdesk.mobile.api.IssueImportSource
import dev.taskdesk.mobile.api.IssueImportStatus
import dev.taskdesk.mobile.api.IssueList
import dev.taskdesk.mobile.api.LinearTeams
import dev.taskdesk.mobile.tr
import dev.taskdesk.mobile.vault.Note
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

// Settings › To-dos and its page Import to-dos, the web's TodoSettings.tsx (the reference) with the same calls (web/api.ts)
// and blocks in the spec's order (web/settings.cases.json `todos`, `todo-import`; SettingsTree.Todos, TodoImport): how the
// To-dos tab looks (its style, how long done ones stay), the groups, and the row into Import to-dos. Import to-dos lists
// Linear, GitHub Issues and a CSV file, each opening its own page with what to pick, a preview and its last runs. A run
// brings the open issues into shared groups; run again, it adds the new ones and follows what was closed or moved there
// (server/issueimport.ts). ios/Taskdesk/TodoSettings.swift is the iPhone's.

/** The colours a group can take (web/todos.ts GROUP_COLORS). */
private val GROUP_COLORS = listOf("#2563eb", "#16a34a", "#d97706", "#9333ea", "#dc2626", "#0891b2", "#db2777", "#65a30d")

private fun colorOf(hex: String): Color = runCatching { Color(android.graphics.Color.parseColor(hex)) }.getOrDefault(Color.Gray)

/** A source in the order the page lists it, with its one line when it has not run yet (web SOURCES). */
private class Source(val id: String, val label: String, val about: String, val logo: Int, val tinted: Boolean)

private val SOURCES = listOf(
    Source("linear", SettingsTree.TodoImport.LINEAR, "With your own Linear API key", R.drawable.logo_src_linear, false), // i18n-ignore: translated where shown
    Source("github", SettingsTree.TodoImport.GITHUB, "With your GitHub login", R.drawable.logo_src_github, true), // i18n-ignore: translated where shown
    Source("csv", SettingsTree.TodoImport.CSV, "Jira, Asana, Trello, ClickUp, Notion", R.drawable.logo_src_csv, true), // i18n-ignore: translated where shown
)

private fun failed(e: Throwable) = Note(false, e.message ?: tr("Did not work"))

/** What one run did, in one line (the notice after a run; web `importText`). */
internal fun importText(from: String, r: IssueImportResult): String {
    val into = if (r.groups.isNotEmpty()) tr(" into {groups}", "groups" to r.groups.joinToString(", ")) else ""
    val parts = listOfNotNull(
        if (r.added > 0) tr(if (r.added == 1) "{n} new to-do" else "{n} new to-dos", "n" to r.added) else null,
        if (r.updated > 0) tr(if (r.updated == 1) "{n} took the status from {from}" else "{n} took their status from {from}", "n" to r.updated, "from" to from) else null,
    )
    if (parts.isEmpty()) return tr("Nothing new from {from}: everything open there is here already.", "from" to from)
    return tr("Imported from {from}{into}: {what}.", "from" to from, "into" to into, "what" to parts.joinToString(", "))
}

/** A run in the list of last runs: what came in (web `runLine`). */
private fun runLine(r: IssueImportRun): String {
    val what = listOfNotNull(
        if (r.added > 0) tr(if (r.added == 1) "{n} new to-do" else "{n} new to-dos", "n" to r.added) else null,
        if (r.updated > 0) tr(if (r.updated == 1) "{n} status changed" else "{n} statuses changed", "n" to r.updated) else null,
    )
    return if (what.isEmpty()) tr("Nothing new") else what.joinToString(", ")
}

/** A source's state in one line: how many of its to-dos are here and when it last ran (web `stateLine`). */
private fun stateLine(s: IssueImportSource?, about: String): String {
    if (s == null || (s.all == 0 && s.runs.isEmpty())) return tr(about)
    val n = tr(if (s.open == 1) "{n} open to-do" else "{n} open to-dos", "n" to s.open)
    val last = s.runs.firstOrNull() ?: return n
    return "$n · ${tr("last run {when}", "when" to ago(last.at))}"
}

// ---- Shared bits ----

/** A page of Settings whose content scrolls as one column. */
@Composable
private fun TodoPage(title: String, onBack: () -> Unit, content: @Composable () -> Unit) {
    SettingsPage(title, onBack) { pad ->
        Column(Modifier.padding(pad).fillMaxSize().verticalScroll(rememberScrollState())) {
            content()
            Spacer8()
            Spacer8()
        }
    }
}

/** A row with a title, a line under it and what is on the right; with `onClick` a chevron too. */
@Composable
private fun TwoLineRow(title: String, sub: String? = null, enabled: Boolean = true, onClick: (() -> Unit)? = null, lead: @Composable (() -> Unit)? = null, trailing: @Composable () -> Unit = {}) {
    val p = LocalPalette.current
    Row(
        Modifier.fillMaxWidth().let { if (onClick != null) it.clickable(enabled = enabled, onClick = onClick) else it }
            .padding(start = 16.dp, end = 12.dp, top = 10.dp, bottom = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (lead != null) { lead(); Box(Modifier.size(12.dp)) }
        Column(Modifier.weight(1f).padding(end = 8.dp)) {
            Text(title, color = if (enabled) p.ink else p.inkFaint, maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (!sub.isNullOrEmpty()) Text(sub, style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
        }
        trailing()
        if (onClick != null) Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, tint = p.inkFaint, modifier = Modifier.padding(start = 4.dp).size(20.dp))
    }
}

/** A short note that only says something (a hint under a block, a problem). */
@Composable
private fun Hint(text: String) = SetFoot(text)

/** A source's logo: Linear's own colours, GitHub's mark and the paper clip in the ink colour (web: the logos in TodoSettings.tsx). */
@Composable
private fun SourceLogo(s: Source) {
    val m = Modifier.size(22.dp)
    if (s.tinted) Icon(painterResource(s.logo), null, tint = LocalPalette.current.ink, modifier = m) else Image(painterResource(s.logo), null, modifier = m)
}

// ---------- Settings › To-dos ----------

/** Settings › To-dos: View (To-do style, Show done ones), Groups, and Bring in to-dos (the row into Import to-dos). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun TodosSettingsPage(call: SettingsCall, multi: Boolean, offline: Boolean, actions: SettingsActions, onImport: () -> Unit, onBack: () -> Unit) {
    val t = SettingsTree.Todos
    val personal = rememberPersonalSettings(actions)
    val scope = rememberCoroutineScope()
    var data by remember { mutableStateOf<IssueList?>(null) }
    var status by remember { mutableStateOf<IssueImportStatus?>(null) }
    var note by remember { mutableStateOf<Note?>(null) }
    suspend fun load() { runCatching { call.read<IssueList>("/api/issues") }.onSuccess { data = it }.onFailure { note = failed(it) } }
    LaunchedEffect(Unit) {
        load()
        status = runCatching { call.read<IssueImportStatus>("/api/issues/import") }.getOrNull()
    }
    TodoPage(tr(SettingsTree.section("todos").key), onBack) {
        NoteRow(personal.note ?: note)

        // View: the person's own settings, on all their devices (GET/POST /api/settings/personal).
        Head(tr(t.VIEW))
        // Show in the sidebar: the To-dos tab on this device (SideHide), its one switch.
        val ctx = LocalContext.current
        val hidden by dev.taskdesk.mobile.SideHide.hidden.collectAsState()
        SwitchRow(tr(t.SHOW_IN_SIDEBAR), null, dev.taskdesk.mobile.SideHide.isShown(hidden, dev.taskdesk.mobile.SideRow.TODOS), true) { on ->
            dev.taskdesk.mobile.SideHide.setHidden(ctx, dev.taskdesk.mobile.SideRow.TODOS, !on)
        }
        val style = personal.text("todoStyle") ?: "simple"
        Text(tr(t.TODO_STYLE), color = LocalPalette.current.ink, modifier = Modifier.padding(start = 16.dp, top = 8.dp))
        SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
            listOf("simple" to tr("Simple"), "advanced" to tr("Advanced")).forEachIndexed { n, (id, label) ->
                SegmentedButton(
                    selected = IssueRules.simpleStyle(style) == (id == "simple"),
                    onClick = { scope.launch { personal.put("todoStyle", id) } },
                    enabled = personal.ready && !offline,
                    shape = SegmentedButtonDefaults.itemShape(n, 2), icon = {},
                ) { Text(label, maxLines = 1) }
            }
        }
        SetFoot(tr("Simple: a plain checklist by due date. Advanced: like Linear, with a board, status, priority and tags. Your own setting, on all your devices"))
        val window = IssueRules.doneWindowOf(personal.text("doneWindow"))
        var pickDone by remember { mutableStateOf(false) }
        Box {
            SettingsRow(tr(t.SHOW_DONE), value = tr(IssueRules.DONE_WINDOWS.first { it.id == window }.name), enabled = personal.ready && !offline, chevron = false) { pickDone = true }
            DropdownMenu(pickDone, onDismissRequest = { pickDone = false }, modifier = Modifier.align(Alignment.TopEnd)) {
                IssueRules.DONE_WINDOWS.forEach { w ->
                    DropdownMenuItem(text = { Text(tr(w.name)) }, onClick = { pickDone = false; scope.launch { personal.put("doneWindow", w.id) } })
                }
            }
        }
        SetFoot(tr("How long done to-dos stay on the board and in the list"))

        Head(tr(t.AI_AGENTS))
        val agentMode = IssueRules.agentTodosOf(personal.text("agentTodos"))
        var pickAgentTodos by remember { mutableStateOf(false) }
        Box {
            SettingsRow(tr(t.AGENT_TODOS), value = tr(agentMode.name), enabled = personal.ready && !offline, chevron = false) { pickAgentTodos = true }
            DropdownMenu(pickAgentTodos, onDismissRequest = { pickAgentTodos = false }, modifier = Modifier.align(Alignment.TopEnd)) {
                IssueRules.AGENT_TODO_MODES.forEach { m ->
                    DropdownMenuItem(text = { Text(tr(m.name)) }, onClick = { pickAgentTodos = false; scope.launch { personal.put("agentTodos", m.id) } })
                }
            }
        }
        SetFoot(tr(agentMode.tip))

        GroupsBlock(call, data, multi, offline, onNote = { note = it }) { scope.launch { load() } }

        // Bring in to-dos: the row into Import to-dos.
        Head(tr(t.BRING_IN))
        val used = status?.let { s -> SOURCES.count { s.of(it.id).all > 0 || s.of(it.id).runs.isNotEmpty() } } ?: 0
        TwoLineRow(
            tr(SettingsTree.rowKey(t.IMPORT)),
            if (used > 0) tr("Linear, GitHub Issues or a CSV file · {n} in use", "n" to used) else tr("Linear, GitHub Issues or a CSV file"),
            onClick = onImport,
        )
    }
}

/** The groups: each with its colour, name, key, who sees it and its open to-dos; a tap edits it; a new one at the end.
 *  Removing one keeps its to-dos (without a group); Undo makes it again and puts them back (the web's GroupsBlock). */
@Composable
private fun GroupsBlock(call: SettingsCall, data: IssueList?, multi: Boolean, offline: Boolean, onNote: (Note?) -> Unit, reload: () -> Unit) {
    val scope = rememberCoroutineScope()
    var open by remember { mutableStateOf<String?>(null) }
    var adding by remember { mutableStateOf("") }
    val p = LocalPalette.current
    Head(tr(SettingsTree.Todos.GROUPS))
    SetFoot(if (multi) tr("The projects of the team (Bots' companies too). A shared group shows to everyone of this server.") else tr("Your projects (Bots' companies too)."))
    if (data == null) { SkeletonRows(3); return }
    fun openOf(g: IssueGroup) = data.issues.count { it.group == g.id && !IssueRules.closed(it) }
    data.groups.forEach { g ->
        val meta = if (multi) "${g.key} · ${if (g.shared) tr("shared") else tr("only you")}" else g.key
        TwoLineRow(
            g.name, meta, enabled = !offline, onClick = { open = g.id },
            lead = { Box(Modifier.size(12.dp).background(colorOf(g.color), CircleShape)) },
        ) { Text(tr("{n} open", "n" to openOf(g)), style = MaterialTheme.typography.bodySmall, color = p.inkFaint) }
    }
    fun add() {
        val name = adding.trim()
        if (name.isEmpty()) return
        scope.launch {
            runCatching { call.send<IssueGroup>("/api/issues/groups", mapOf("name" to name, "shared" to multi)) }
                .onSuccess { adding = ""; onNote(null); reload(); open = it.id }
                .onFailure { onNote(failed(it)) }
        }
    }
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        OutlinedTextField(
            adding, { adding = it }, label = { Text(tr("New group")) }, singleLine = true, enabled = !offline,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done), keyboardActions = KeyboardActions(onDone = { add() }),
            modifier = Modifier.weight(1f),
        )
        if (adding.isNotBlank()) Button(onClick = { add() }, enabled = !offline, modifier = Modifier.padding(start = 8.dp)) { Text(tr("Add")) }
    }
    data.groups.firstOrNull { it.id == open }?.let { g ->
        GroupEditor(g, data.issues, call, multi, offline, onNote, reload) { open = null }
    }
}

/** One group's editor: Name, Colour, Shared with the team (a shared server) and Remove the group. Each change is saved at
 *  once and offers Undo, like the web's. */
@Composable
private fun GroupEditor(g: IssueGroup, issues: List<Issue>, call: SettingsCall, multi: Boolean, offline: Boolean, onNote: (Note?) -> Unit, reload: () -> Unit, onClose: () -> Unit) {
    val scope = rememberCoroutineScope()
    var name by remember(g.id) { mutableStateOf(g.name) }
    var confirm by remember { mutableStateOf(false) }
    val path = "/api/issues/groups/" + java.net.URLEncoder.encode(g.id, "UTF-8")
    fun save(f: Map<String, Any?>) {
        val back = f.mapValues { (k, _) -> when (k) { "name" -> g.name; "color" -> g.color; "shared" -> g.shared; else -> null } }
        scope.launch {
            runCatching { call.send<IssueGroup>(path, f) }
                .onSuccess {
                    onNote(null); reload()
                    val what = if (f["name"] != null && f["name"] != g.name) tr("Renamed the group “{name}”", "name" to g.name) else tr("Changed the group “{name}”", "name" to g.name)
                    SettingsUndo.record(what) { runCatching { call.send<IssueGroup>(path, back) }; reload() }
                }
                .onFailure { onNote(failed(it)) }
        }
    }
    fun remove() {
        val members = issues.filter { it.group == g.id }.map { it.id }
        scope.launch {
            runCatching { call(path, "DELETE", null) }
                .onSuccess {
                    onNote(null); onClose(); reload()
                    SettingsUndo.record(tr("Removed the group “{name}”", "name" to g.name)) {
                        val n = call.send<IssueGroup>("/api/issues/groups", mapOf("name" to g.name, "color" to g.color, "shared" to g.shared, "key" to g.key))
                        members.forEach { id -> runCatching { call.send<Issue>("/api/issues/" + java.net.URLEncoder.encode(id, "UTF-8"), mapOf("group" to n.id)) } }
                        reload()
                    }
                }
                .onFailure { onNote(failed(it)) }
        }
    }
    fun close() {
        val n = name.trim()
        if (n.isNotEmpty() && n != g.name) save(mapOf("name" to n))
        onClose()
    }
    AlertDialog(
        onDismissRequest = { close() },
        title = { Text(g.name) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                OutlinedTextField(
                    name, { name = it }, label = { Text(tr("Name")) }, singleLine = true, enabled = !offline,
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done), keyboardActions = KeyboardActions(onDone = { close() }),
                    modifier = Modifier.fillMaxWidth(),
                )
                Text(tr("Colour"), style = MaterialTheme.typography.labelLarge, color = LocalPalette.current.inkFaint)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    GROUP_COLORS.forEach { c ->
                        val on = g.color.equals(c, ignoreCase = true)
                        Box(
                            Modifier.size(28.dp).background(colorOf(c), CircleShape)
                                .let { if (on) it.border(3.dp, LocalPalette.current.ink, CircleShape) else it }
                                .clickable(enabled = !offline && !on, onClickLabel = tr("Colour {c}", "c" to c)) { save(mapOf("color" to c)) },
                        )
                    }
                }
                // A shared server only: whether everyone of it sees the group.
                if (multi) Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(tr("Shared with the team"), color = LocalPalette.current.ink, modifier = Modifier.weight(1f))
                    Switch(checked = g.shared, onCheckedChange = { save(mapOf("shared" to it)) }, enabled = !offline, colors = tdSwitchColors())
                }
                Column {
                    OutlinedButton(onClick = { confirm = true }, enabled = !offline) { Text(tr("Remove the group")) }
                    Text(tr("Its to-dos stay, without a group"), style = MaterialTheme.typography.bodySmall, color = LocalPalette.current.inkFaint)
                }
            }
        },
        confirmButton = { TextButton(onClick = { close() }) { Text(tr("Done")) } },
    )
    if (confirm) AlertDialog(
        onDismissRequest = { confirm = false },
        title = { Text(tr("Remove the group")) },
        text = { Text(tr("Its to-dos stay, without a group")) },
        confirmButton = { TextButton(onClick = { confirm = false; remove() }) { Text(tr("Remove"), color = LocalPalette.current.danger) } },
        dismissButton = { TextButton(onClick = { confirm = false }) { Text(tr("Cancel")) } },
    )
}

// ---------- Settings › To-dos › Import to-dos ----------

/** Settings › To-dos › Import to-dos: Linear, GitHub Issues and a CSV file as rows, each opening its own page. */
@Composable
internal fun TodoImportPage(call: SettingsCall, offline: Boolean, onBack: () -> Unit) {
    var status by remember { mutableStateOf<IssueImportStatus?>(null) }
    var source by remember { mutableStateOf<String?>(null) }
    var note by remember { mutableStateOf<Note?>(null) }
    var seq by remember { mutableStateOf(0) }
    LaunchedEffect(seq) { runCatching { call.read<IssueImportStatus>("/api/issues/import") }.onSuccess { status = it }.onFailure { note = failed(it) } }
    BackHandler(enabled = source != null) { source = null; note = null }
    val one = SOURCES.firstOrNull { it.id == source }
    if (one != null) {
        TodoPage(tr(one.label), { source = null; note = null }) {
            NoteRow(note)
            val ran: (Note) -> Unit = { note = it; seq++ }
            when (one.id) {
                "linear" -> LinearImport(call, offline, ran) { note = it }
                "github" -> GithubImport(call, offline, ran) { note = it }
                else -> CsvImport(call, offline, ran) { note = it }
            }
            LastRuns(status?.of(one.id)?.runs.orEmpty())
        }
        return
    }
    TodoPage(tr(SettingsTree.section("todo-import").key), onBack) {
        SetFoot(tr("The open ones come over into shared groups. Run it again any time: it adds the new ones and closes what was closed there."))
        NoteRow(note)
        Spacer8()
        SOURCES.forEach { s ->
            TwoLineRow(tr(s.label), status?.let { stateLine(it.of(s.id), s.about) } ?: tr(s.about), onClick = { note = null; source = s.id }, lead = { SourceLogo(s) })
        }
    }
}

@Composable
private fun LastRuns(runs: List<IssueImportRun>) {
    if (runs.isEmpty()) return
    Head(tr("Last runs"))
    runs.forEach { r ->
        TwoLineRow(ago(r.at), r.what.joinToString(", ").takeIf { it.isNotEmpty() }) {
            Text(runLine(r), style = MaterialTheme.typography.bodySmall, color = LocalPalette.current.inkFaint)
        }
    }
}

/** A list to tick (teams, repositories) with All / None in the block's head and a filter once it is long (web `Picks`). */
@Composable
private fun Picks(title: String, items: List<String>, picked: Set<String>, setPicked: (Set<String>) -> Unit, render: @Composable (String) -> Unit) {
    var q by remember { mutableStateOf("") }
    val shown = if (q.isBlank()) items else items.filter { it.lowercase().contains(q.trim().lowercase()) }
    Row(Modifier.fillMaxWidth().padding(end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.weight(1f)) { Head(title) }
        TextButton(onClick = { setPicked(picked + shown) }) { Text(tr("All")) }
        TextButton(onClick = { setPicked(picked - shown.toSet()) }) { Text(tr("None")) }
    }
    if (items.size > 8) OutlinedTextField(
        q, { q = it }, label = { Text(tr("Filter")) }, singleLine = true,
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp),
    )
    shown.forEach { id ->
        Row(
            Modifier.fillMaxWidth().clickable { setPicked(if (id in picked) picked - id else picked + id) }.padding(horizontal = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Checkbox(checked = id in picked, onCheckedChange = { setPicked(if (it) picked + id else picked - id) })
            Box(Modifier.weight(1f)) { render(id) }
        }
    }
}

/** The one action of a source's page, right under its block. */
@Composable
private fun Go(label: String, enabled: Boolean, onClick: () -> Unit) {
    Button(onClick = onClick, enabled = enabled, modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp)) { Text(label) }
}

@Composable
private fun Meta(text: String) = Text(text, style = MaterialTheme.typography.bodySmall, color = LocalPalette.current.inkFaint)

/** Linear: the person's own key (asked for here when it is missing), the teams to pick, and the run. */
@Composable
private fun LinearImport(call: SettingsCall, offline: Boolean, ran: (Note) -> Unit, onNote: (Note?) -> Unit) {
    val scope = rememberCoroutineScope()
    var teams by remember { mutableStateOf<LinearTeams?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }
    var needsKey by remember { mutableStateOf(false) }
    var picked by remember { mutableStateOf<Set<String>>(emptySet()) }
    var key by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var seq by remember { mutableStateOf(0) }
    LaunchedEffect(seq) {
        problem = null; needsKey = false
        runCatching { call.read<LinearTeams>("/api/issues/import/linear") }
            .onSuccess { teams = it; picked = it.teams.map { t -> t.key }.toSet() }
            .onFailure { e -> val m = e.message ?: tr("Did not work"); problem = m; needsKey = m.contains("No Linear key") }
    }
    fun saveKey() {
        if (key.isBlank()) return
        busy = true
        scope.launch {
            // i18n-ignore: the key's title in the vault
            runCatching { call("/api/secrets/set", "POST", mapOf("name" to "LINEAR_API_KEY", "value" to key.trim(), "title" to "Linear API key")) }
                .onSuccess { busy = false; key = ""; onNote(null); seq++ }
                .onFailure { busy = false; onNote(failed(it)) }
        }
    }
    if (needsKey) {
        Head(tr("Your Linear key"))
        OutlinedTextField(
            key, { key = it }, label = { Text(tr("Linear API key")) }, singleLine = true, enabled = !offline && !busy,
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Done, autoCorrectEnabled = false),
            keyboardActions = KeyboardActions(onDone = { saveKey() }),
            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp),
        )
        Go(tr("Save key"), key.isNotBlank() && !offline && !busy) { saveKey() }
        Hint(tr("Make one in Linear under Settings › Account › Security & access › Personal API keys. It goes into your Keys as LINEAR_API_KEY."))
        return
    }
    problem?.let { Hint(it); return }
    val list = teams ?: run { SkeletonRows(3, label = tr("Asking Linear for your teams…")); return }
    if (list.teams.isEmpty()) { Hint(tr("This Linear key sees no teams.")); return }
    val name = list.teams.associate { it.key to it.name }
    Picks(tr("Teams"), list.teams.map { it.key }, picked, { picked = it }) { k ->
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(name[k].orEmpty(), color = LocalPalette.current.ink, modifier = Modifier.padding(end = 6.dp))
            Meta(k)
        }
    }
    if (!list.own) Hint(tr("With this server's Linear key (it reads the whole workspace). Your own key goes into your Keys as LINEAR_API_KEY."))
    Go(
        if (busy) tr("Importing from Linear…") else tr(if (picked.size == 1) "Import from {n} team" else "Import from {n} teams", "n" to picked.size),
        picked.isNotEmpty() && !busy && !offline,
    ) {
        busy = true
        scope.launch {
            runCatching { call.send<IssueImportResult>("/api/issues/import/linear", mapOf("teams" to picked.toList())) }
                .onSuccess { busy = false; ran(Note(true, importText("Linear", it))) }
                .onFailure { busy = false; onNote(failed(it)) }
        }
    }
}

/** GitHub Issues: the repositories the person's GitHub login sees, to pick, and the run. */
@Composable
private fun GithubImport(call: SettingsCall, offline: Boolean, ran: (Note) -> Unit, onNote: (Note?) -> Unit) {
    val scope = rememberCoroutineScope()
    var repos by remember { mutableStateOf<GithubRepos?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }
    var picked by remember { mutableStateOf<Set<String>>(emptySet()) }
    var busy by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        runCatching { call.read<GithubRepos>("/api/issues/import/github") }.onSuccess { repos = it }.onFailure { problem = it.message ?: tr("Did not work") }
    }
    problem?.let { Hint(it); return }
    val list = repos ?: run { SkeletonRows(3, label = tr("Asking GitHub for your repositories…")); return }
    if (list.repos.isEmpty()) { Hint(tr("Your GitHub login sees no repositories with issues.")); return }
    val by = list.repos.associateBy { it.name }
    Picks(tr("Repositories"), list.repos.map { it.name }, picked, { picked = it }) { n ->
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(n, color = LocalPalette.current.ink, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(end = 6.dp))
            if (by[n]?.isPrivate == true) Meta(tr("private"))
        }
    }
    Hint(tr("With your own GitHub login. Each repository becomes a group; pull requests stay out."))
    Go(
        if (busy) tr("Importing from GitHub…") else tr(if (picked.size == 1) "Import from {n} repository" else "Import from {n} repositories", "n" to picked.size),
        picked.isNotEmpty() && !busy && !offline,
    ) {
        busy = true
        scope.launch {
            runCatching { call.send<IssueImportResult>("/api/issues/import/github", mapOf("repos" to picked.toList())) }
                .onSuccess { busy = false; ran(Note(true, importText("GitHub", it))) }
                .onFailure { busy = false; onNote(failed(it)) }
        }
    }
}

/** The fields the preview lists, in the order people read them (web FIELD_NAMES); the second is the tr() key. */
private val FIELD_NAMES = listOf(
    "title" to "Title", "id" to "Key", "status" to "Status", "priority" to "Priority", "assignee" to "Who does it", // i18n-ignore: translated where shown
    "labels" to "Labels", "due" to "Due date", "group" to "Group", "notes" to "Notes", "completed" to "Completed", // i18n-ignore: translated where shown
)

/** A CSV file (Jira, Asana, Trello, ClickUp, Notion …): picked from the phone, previewed by the server, then imported. */
@Composable
private fun CsvImport(call: SettingsCall, offline: Boolean, ran: (Note) -> Unit, onNote: (Note?) -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var file by remember { mutableStateOf<Pair<String, String>?>(null) }
    var preview by remember { mutableStateOf<CsvPreview?>(null) }
    var busy by remember { mutableStateOf(false) }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
        uri ?: return@rememberLauncherForActivityResult
        scope.launch {
            val name = FileNames.of(ctx, uri)
            val text = withContext(Dispatchers.IO) {
                runCatching {
                    val size = ctx.contentResolver.openAssetFileDescriptor(uri, "r")?.use { it.length } ?: -1L
                    if (size > 8L * 1024 * 1024) null
                    else ctx.contentResolver.openInputStream(uri)?.use { it.readBytes() }?.takeIf { it.size <= 8 * 1024 * 1024 }?.toString(Charsets.UTF_8)
                }.getOrNull()
            }
            if (text == null) { onNote(Note(false, tr("The file is larger than 8 MB."))); return@launch }
            file = name to text
            preview = null
            onNote(null)
            runCatching { call.send<CsvPreview>("/api/issues/import/csv", mapOf("csv" to text, "name" to name, "preview" to true)) }
                .onSuccess { preview = it }
                .onFailure { file = null; onNote(failed(it)) }
        }
    }
    val types = arrayOf("text/csv", "text/comma-separated-values", "text/plain", "text/tab-separated-values")
    Spacer8()
    val f = file
    val pv = preview
    TwoLineRow(
        f?.first ?: tr("CSV file"),
        when {
            pv != null -> tr("{open} open of {rows} rows, into {groups}.", "open" to pv.open, "rows" to pv.rows, "groups" to (pv.groups.joinToString(", ").ifEmpty { "—" }))
            f != null -> tr("Reading the file…")
            else -> null
        },
    ) {
        OutlinedButton(onClick = { pick.launch(types) }, enabled = !offline && !busy) { Text(if (f != null) tr("Other file") else tr("Choose a CSV file")) }
    }
    Hint(tr("An export of Jira, Asana, Trello, ClickUp, Notion, Linear or any table with a title column. Taskdesk finds the columns itself and shows them first."))
    if (pv == null || f == null) return
    if (pv.columns["title"].isNullOrEmpty()) {
        Hint(tr("No title column found: the first row needs a header like Summary, Title, Name, Task name or Card name."))
        return
    }
    Head(tr("Columns"))
    FIELD_NAMES.forEach { (field, label) ->
        val col = pv.columns[field]?.takeIf { it.isNotEmpty() } ?: return@forEach
        InfoRow(tr(label), col)
    }
    if (pv.sample.isNotEmpty()) {
        Head(tr("First rows"))
        pv.sample.forEach { s ->
            TwoLineRow(if (s.key.isNotEmpty()) "${s.key}  ${s.text}" else s.text) { Meta(IssueRules.name(s.status)) }
        }
    }
    Go(
        if (busy) tr("Importing…") else tr(if (pv.open == 1) "Import {n} to-do" else "Import {n} to-dos", "n" to pv.open),
        pv.open > 0 && !busy && !offline,
    ) {
        busy = true
        scope.launch {
            runCatching { call.send<IssueImportResult>("/api/issues/import/csv", mapOf("csv" to f.second, "name" to f.first)) }
                .onSuccess { busy = false; file = null; preview = null; ran(Note(true, importText(f.first, it))) }
                .onFailure { busy = false; onNote(failed(it)) }
        }
    }
}
