package dev.taskdesk.mobile.ui

import dev.taskdesk.mobile.tr
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.SuggestionChip
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import dev.taskdesk.mobile.BotRules
import dev.taskdesk.mobile.Bots
import dev.taskdesk.mobile.PeopleRules
import dev.taskdesk.mobile.WorkRules
import dev.taskdesk.mobile.api.BotStats
import dev.taskdesk.mobile.api.PersonItem
import dev.taskdesk.mobile.api.TaskItem

/**
 * A Bot's page on the phone (ios/Taskdesk/BotSheet.swift, docs/bots.md; the web's Bot settings): its state, its work
 * list (Backlog, In progress, Done), its routines (Run now, Pause, Resume), its face, name, job, budget and level, and
 * End Bot. Every change is a task action (`bot`, `rename`, `pause-job`, `resume-job`, `run-job`), the same calls as the
 * web. `run` makes one and says whether it worked. Anything can open it: the chat's ⋯ menu and a Bot's tiles.
 * `stats`: the Bot's line of GET /api/bots (null while it loads, or when the task is no longer a Bot).
 * The web's Bot settings fields too: Company and Team (its unit in the org; suggestions from `bots`, every Bot I see),
 * and on a shared Taskdesk (`shared`) its People, who it asks, the Owner (only the owner hands it over) and, for the
 * person it is offered to, Take it over / No (task action `take-bot`). `me`: my person id; `people`: the server's
 * people; `flash`: a toast after Save or a takeover.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun BotSheet(
    task: TaskItem,
    stats: BotStats?,
    offline: Boolean,
    run: (action: String, body: Map<String, Any?>, done: (Boolean) -> Unit) -> Unit,
    onDismiss: () -> Unit,
    bots: List<BotStats> = emptyList(),
    shared: Boolean = false,
    me: String? = null,
    people: Map<String, PersonItem> = emptyMap(),
    flash: (String) -> Unit = {},
) {
    val p = LocalPalette.current
    val b = stats?.bot
    var edit by remember { mutableStateOf<BotRules.Edit?>(null) }
    var busy by remember { mutableStateOf<String?>(null) }
    var confirmEnd by remember { mutableStateOf(false) }
    LaunchedEffect(b) {
        if (edit != null || b == null) return@LaunchedEffect
        edit = BotRules.Edit.of(b, shared, task.owner, task.ownerOffer?.to)
    }
    fun nameOf(id: String?) = id?.takeIf { it.isNotEmpty() }?.let { PeopleRules.name(it, people) } ?: tr("Owner")
    fun act(action: String, body: Map<String, Any?>, key: String, then: () -> Unit = {}) {
        busy = key
        run(action, body) { ok -> busy = null; if (ok) then() }
    }
    fun save() {
        val info = b ?: return
        val e = edit ?: return
        busy = "save"
        run("bot", e.body()) { ok ->
            if (!ok) { busy = null; return@run }
            val done = { busy = null; flash(BotRules.savedText(e, nameOf(e.owner))); onDismiss() }
            // The title follows the name while it is still the Bot's own ("🤖 Name"), like when the Bot was made.
            val title = e.title(task.title, info)
            if (title == null) done() else run("rename", mapOf("title" to title)) { done() }
        }
    }
    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Scaffold(
            containerColor = p.bg,
            topBar = {
                TopAppBar(
                    title = { Text(b?.let { dev.taskdesk.mobile.BotRules.botTitle(it.face, it.name) } ?: "Bot", fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                    navigationIcon = { IconButton(onClick = onDismiss) { Icon(Icons.Filled.Close, tr("Close")) } },
                    actions = {
                        if (b != null) TextButton(onClick = ::save, enabled = !offline && busy == null && edit?.valid == true && edit?.changed(b) == true) { Text(tr("Save"), Modifier.busy(busy == "save")) }
                    },
                    colors = TopAppBarDefaults.topAppBarColors(containerColor = p.bg),
                )
            },
        ) { pad ->
            Box(Modifier.padding(pad).fillMaxSize().imePadding(), contentAlignment = Alignment.TopCenter) {
                Column(
                    Modifier.widthIn(max = 640.dp).fillMaxWidth().verticalScroll(rememberScrollState()).padding(bottom = 24.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    val e = edit
                    if (stats == null || b == null || e == null) {
                        if (task.isBot) SheetGroup { SkeletonRows(4, meta = false, trailing = SkeletonTrailing.VALUE, divided = true) }
                        else SheetFoot(tr("This is no longer a Bot."))
                        return@Column
                    }
                    SheetGroup {
                        Fact(tr("State"), Bots.state(stats))
                        b.metric?.text?.takeIf { it.isNotBlank() }?.let { Fact(tr("Outcome"), it) }
                        Fact(tr("Spend"), BotRules.spendText(stats.spent, stats.budget))
                        stats.aiCost?.let { Fact(tr("AI use this week"), BotRules.money(it)) }
                    }
                    SheetHead(tr("Work"))
                    val all = WorkRules.sorted(task.work)
                    val open = all.filter { it.status != "done" }
                    val done = all.filter { it.status == "done" }
                    var showDone by remember { mutableStateOf(false) }
                    var title by remember { mutableStateOf("") }
                    val canEdit = !offline && busy == null
                    @Composable fun item(w: TaskItem.WorkItem) {
                        androidx.compose.runtime.key(w.id) {
                            WorkRow(w, canEdit) { change -> act("work", mapOf("id" to w.id) + change, w.id) }
                        }
                    }
                    SheetGroup {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            OutlinedTextField(title, { title = it }, singleLine = true, label = { Text(tr("Add work")) },
                                enabled = canEdit, modifier = Modifier.weight(1f))
                            TextButton(enabled = canEdit && title.isNotBlank(), onClick = {
                                act("work", mapOf("title" to title.trim(), "status" to "backlog"), "add-work") { title = "" }
                            }) { Text(tr("Add")) }
                        }
                        if (open.isEmpty()) Text(tr("Nothing in progress or waiting."), color = p.inkMuted)
                        open.forEach { item(it) }
                        if (done.isNotEmpty()) {
                            Row(Modifier.fillMaxWidth().clickable { showDone = !showDone }.padding(vertical = 4.dp),
                                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                Disclosure(showDone)
                                Text(tr("Done ({n})", "n" to done.size), color = p.inkMuted)
                            }
                            if (showDone) done.forEach { item(it) }
                        }
                    }
                    SheetHead(tr("Routines"))
                    val jobs = task.workflow?.jobs.orEmpty()
                    SheetGroup {
                        if (jobs.isEmpty()) Text(tr("No routine: it wakes up only when you write to it."), color = p.inkMuted)
                        jobs.forEachIndexed { i, j ->
                            if (i > 0) Spacer(Modifier.size(6.dp))
                            androidx.compose.runtime.key(j.id ?: i) {
                                Routine(j, enabled = canEdit && (!shared || me == task.owner), working = stats.working, busy = busy == j.id) { action, body ->
                                    j.id?.takeIf { it.isNotBlank() }?.let { id -> act(action, mapOf("jobId" to id) + body, id) }
                                }
                            }
                        }
                    }
                    SheetFoot(tr("Run now starts a wake-up at once. A paused routine does not run and costs nothing."))
                    // The person it is offered to: take it over, or say no (web Bots.tsx `TakeOver`).
                    if (shared && task.owner != null && me != null && task.ownerOffer?.to == me) {
                        TakeOver(nameOf(task.owner), enabled = !offline && busy == null, busy = busy == "take") { no ->
                            act("take-bot", if (no) mapOf("no" to true) else emptyMap(), "take") {
                                flash(if (no) tr("Said no: it stays with {name}.", "name" to nameOf(task.owner))
                                    else (BotRules.faceText(b.face) + " " + tr("{name} is yours now.", "name" to b.name)).trim())
                                onDismiss()
                            }
                        }
                    }
                    SheetHead("Bot")
                    SheetGroup {
                        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                            BotFace(face = e.face.ifBlank { BotRules.DEFAULT_FACE }, size = 40.dp)
                            OutlinedTextField(e.name, { edit = e.copy(name = it) }, singleLine = true, label = { Text(tr("Name")) },
                                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words), modifier = Modifier.weight(1f))
                        }
                        BotColorPicker(face = e.face.ifBlank { BotRules.DEFAULT_FACE }, onPick = { edit = e.copy(face = it) })
                        OutlinedTextField(e.job, { edit = e.copy(job = it) }, minLines = 2, maxLines = 6, label = { Text(tr("Job")) },
                            placeholder = { Text(tr("What it owns, in one or two sentences")) }, modifier = Modifier.fillMaxWidth())
                    }
                    SheetGroup {
                        Suggested(e.company, { edit = e.copy(company = it) }, tr("Company"), tr("e.g. Acme"), BotRules.companySuggestions(bots))
                        Suggested(e.unit, { edit = e.copy(unit = it) }, tr("Team"), tr("e.g. Engineering / Platform"), BotRules.unitsOf(bots))
                    }
                    SheetFoot(tr("Its team in your org. Use / for a subteam, e.g. Engineering / Platform. All Bots shows each company as a tree of teams."))
                    SheetGroup {
                        OutlinedTextField(e.budget, { edit = e.copy(budget = it) }, singleLine = true, label = { Text(tr("Budget")) }, placeholder = { Text("0") },
                            prefix = { Text("$") }, suffix = { Text(tr("a month"), color = p.inkMuted) }, isError = e.budgetValue == null,
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), modifier = Modifier.fillMaxWidth())
                        LevelPicker(e.level) { edit = e.copy(level = it) }
                    }
                    SheetFoot(tr("Budget: company spend it may decide on (domains, tools), not AI use; 0 = every payment is a card first. Level: what it may do without asking; everything above it becomes a card."))
                    // A shared Taskdesk: who works with it and who it asks; the owner hands it over (web `Team`, `Owner`).
                    if (shared) {
                        SheetHead(tr("People"))
                        SheetGroup { Team(e, people, ::nameOf) { edit = it } }
                        if (e.team.isNotEmpty()) SheetFoot(tr("Everyone on the team sees the Bot and writes in its thread like in a group chat; it knows who wrote what.") + " " +
                            if (e.notify == "manager") tr("Its cards go to {name}'s Needs you.", "name" to nameOf(e.manager.ifEmpty { task.owner.orEmpty() }))
                            else tr("Its cards go to everyone's Needs you; the first answer counts."))
                        if (task.owner != null && task.owner == me) {
                            SheetHead(tr("Owner"))
                            SheetGroup {
                                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.semantics { contentDescription = tr("Owner") }) {
                                    e.ownerChoices().forEach { id ->
                                        FilterChip(selected = e.owner == id, onClick = { edit = e.copy(owner = id) }, label = { Text(nameOf(id)) },
                                            modifier = Modifier.semantics { role = Role.RadioButton })
                                    }
                                }
                                if (e.offers && e.owner != task.owner) {
                                    Text(tr("Also change where questions go to?"), style = MaterialTheme.typography.labelLarge, color = p.inkMuted)
                                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        FilterChip(
                                            selected = e.routeQuestions == "owner",
                                            onClick = { edit = e.copy(routeQuestions = "owner") },
                                            label = { Text(tr("Send to {name}", "name" to nameOf(e.owner))) },
                                            modifier = Modifier.semantics { role = Role.RadioButton },
                                        )
                                        FilterChip(
                                            selected = e.routeQuestions == "keep",
                                            onClick = { edit = e.copy(routeQuestions = "keep") },
                                            label = { Text(tr("Keep current")) },
                                            modifier = Modifier.semantics { role = Role.RadioButton },
                                        )
                                    }
                                }
                            }
                            SheetFoot(BotRules.ownerHint(e, nameOf(e.owner)))
                        }
                    }
                    if (stats.channel == null) {
                        Spacer(Modifier.size(8.dp))
                        SheetGroup {
                            TextButton(onClick = { confirmEnd = true }, enabled = !offline && busy == null, contentPadding = PaddingValues(0.dp)) {
                                Text(tr("End Bot…"), color = p.danger, modifier = Modifier.busy(busy == "end"))
                            }
                        }
                        SheetFoot(tr("The chat and its routines stay; it is a normal chat again."))
                    }
                }
            }
        }
    }
    if (confirmEnd) AlertDialog(
        onDismissRequest = { confirmEnd = false },
        title = { Text(tr("End the Bot?")) },
        text = { Text(tr("The chat and its routines stay.")) },
        confirmButton = { TextButton(onClick = { confirmEnd = false; act("bot", mapOf("off" to true), "end", onDismiss) }) { Text(tr("End Bot"), color = p.danger) } },
        dismissButton = { TextButton(onClick = { confirmEnd = false }) { Text(tr("Cancel")) } },
    )
}

/** The offer to me (web `TakeOver`): who hands it over, what changes, Take it over / No. */
@Composable
private fun TakeOver(from: String, enabled: Boolean, busy: Boolean, onAnswer: (no: Boolean) -> Unit) {
    val p = LocalPalette.current
    SheetGroup {
        Text(tr("{name} hands this Bot over to you", "name" to from), fontWeight = FontWeight.SemiBold, color = p.ink)
        Text(tr("It then runs as you, with your accounts and logins; its cards, approvals and to-dos come to you, and {name} leaves it. The open chats it started for {name} come along. Its routines pause: resume them after a look.", "name" to from),
            style = MaterialTheme.typography.bodySmall, color = p.inkMuted)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Button(onClick = { onAnswer(false) }, enabled = enabled) { Text(tr("Take it over")) }
            OutlinedButton(onClick = { onAnswer(true) }, enabled = enabled) { Text(tr("No")) }
            if (busy) ShimmerMark(size = 16.dp)
        }
    }
}

/** A free-text field with the names already in use as chips under it (the web's datalist): a tap fills it in. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Suggested(value: String, onValue: (String) -> Unit, label: String, hint: String, all: List<String>) {
    OutlinedTextField(value, onValue, singleLine = true, label = { Text(label) }, placeholder = { Text(hint) },
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words), modifier = Modifier.fillMaxWidth())
    val shown = BotRules.suggest(all, value)
    if (shown.isNotEmpty()) FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        shown.forEach { s ->
            SuggestionChip(onClick = { onValue(s) }, label = { Text(BotRules.suggestionLabel(s)) },
                modifier = Modifier.semantics { contentDescription = tr("Use “{name}”", "name" to BotRules.suggestionLabel(s)) })
        }
    }
}

/** Its people (the owner always), and when someone is on it: ask the manager (one of them) or ask everyone. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Team(e: BotRules.Edit, people: Map<String, PersonItem>, nameOf: (String?) -> String, onEdit: (BotRules.Edit) -> Unit) {
    val p = LocalPalette.current
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.semantics { contentDescription = tr("People") }) {
        FilterChip(selected = true, onClick = {}, enabled = false, label = { Text(tr("{name} · owner", "name" to nameOf(e.taskOwner))) })
        people.values.filter { it.id != e.taskOwner }.sortedBy { it.name.lowercase() }.forEach { person ->
            FilterChip(selected = person.id in e.team, onClick = { onEdit(e.flip(person.id)) }, label = { Text(person.name) })
        }
    }
    if (e.team.isEmpty()) return
    Text(tr("When it needs someone"), style = MaterialTheme.typography.labelLarge, color = p.inkMuted)
    var open by remember { mutableStateOf(false) }
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp), modifier = Modifier.semantics { contentDescription = tr("Who it asks") }) {
        FilterChip(selected = e.notify == "manager", onClick = { onEdit(e.copy(notify = "manager")) }, label = { Text(tr("Ask the manager")) },
            modifier = Modifier.semantics { role = Role.RadioButton })
        Box {
            OutlinedButton(onClick = { open = true }, enabled = e.notify == "manager", contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp),
                modifier = Modifier.semantics { contentDescription = tr("Manager") + ": " + nameOf(e.manager.ifEmpty { e.taskOwner }) }) {
                Text(nameOf(e.manager.ifEmpty { e.taskOwner }))
                Disclosure(open)
            }
            DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
                e.ownerChoices().forEach { id -> DropdownMenuItem(text = { Text(nameOf(id)) }, onClick = { open = false; onEdit(e.copy(manager = id)) }) }
            }
        }
        FilterChip(selected = e.notify == "team", onClick = { onEdit(e.copy(notify = "team")) }, label = { Text(tr("Ask everyone")) },
            modifier = Modifier.semantics { role = Role.RadioButton })
    }
}

@Composable
private fun SheetHead(text: String) {
    Text(text, style = MaterialTheme.typography.labelLarge, color = LocalPalette.current.inkFaint, modifier = Modifier.padding(start = 16.dp, top = 18.dp, bottom = 2.dp))
}

@Composable
private fun SheetFoot(text: String) {
    Text(text, style = MaterialTheme.typography.bodySmall, color = LocalPalette.current.inkFaint, modifier = Modifier.padding(horizontal = 16.dp, vertical = 2.dp))
}

@Composable
private fun SheetGroup(content: @Composable () -> Unit) {
    val p = LocalPalette.current
    Column(Modifier.padding(horizontal = 16.dp, vertical = 4.dp).fillMaxWidth().background(p.surface, RoundedCornerShape(12.dp)).padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) { content() }
}

@Composable
private fun Fact(label: String, value: String) {
    val p = LocalPalette.current
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(label, color = p.ink)
        Text(value, color = p.inkMuted, textAlign = TextAlign.End, modifier = Modifier.weight(1f))
    }
}

/** One item of the work list: a status mark, the title (a link when it has one), its note and who asked. */
@Composable
private fun WorkRow(w: TaskItem.WorkItem, enabled: Boolean, change: (Map<String, Any>) -> Unit) {
    val p = LocalPalette.current
    val uri = LocalUriHandler.current
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        StatusMark(when (w.status) { "done" -> StatusKind.DONE; "doing" -> StatusKind.PROGRESS; else -> StatusKind.TODO })
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            val url = w.url
            if (url != null) Text(w.title, color = p.ink, modifier = Modifier.clickable { runCatching { uri.openUri(url) } }, textDecoration = androidx.compose.ui.text.style.TextDecoration.Underline)
            else Text(w.title, color = p.ink)
            w.note?.takeIf { it.isNotBlank() }?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = p.inkMuted) }
            w.from?.takeIf { it.isNotBlank() }?.let { Text(tr("from {name}", "name" to it), style = MaterialTheme.typography.labelSmall, color = p.inkFaint) }
        }
        var confirm by remember { mutableStateOf(false) }
        BotActions(enabled) { close ->
            for ((status, label) in listOf("backlog" to tr("Backlog"), "doing" to tr("In progress"), "done" to tr("Done"))) {
                if (w.status != status) DropdownMenuItem(text = { Text(label) }, onClick = { close(); change(mapOf("status" to status)) })
            }
            DropdownMenuItem(text = { Text(tr("Remove"), color = p.danger) }, onClick = { close(); confirm = true })
        }
        if (confirm) AlertDialog(
            onDismissRequest = { confirm = false }, title = { Text(w.title) },
            confirmButton = { TextButton(onClick = { confirm = false; change(mapOf("remove" to true)) }) { Text(tr("Remove"), color = p.danger) } },
            dismissButton = { TextButton(onClick = { confirm = false }) { Text(tr("Cancel")) } },
        )
    }
}

/** A routine: when it runs, what it checks, how the last run ended, and Run now / Pause or Resume. */
@Composable
private fun Routine(j: TaskItem.Workflow.Job, enabled: Boolean, working: Boolean, busy: Boolean, onAction: (String, Map<String, Any>) -> Unit) {
    val p = LocalPalette.current
    val paused = j.paused != null
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.Bottom) {
            Text(BotRules.cronWords(j.cron), fontWeight = FontWeight.Medium, modifier = Modifier.weight(1f))
            Text(if (paused) tr("Paused") else j.nextRunAt?.let { tr("Next {when}", "when" to BotRules.whenText(it)) }.orEmpty(),
                style = MaterialTheme.typography.labelMedium, color = if (paused) p.danger else p.inkMuted)
        }
        val n = j.title?.takeIf { it.isNotBlank() }
        if (n != null) Text(n, style = MaterialTheme.typography.bodySmall, color = p.inkMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        else j.prompt?.takeIf { it.isNotBlank() }?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = p.inkMuted, maxLines = 2, overflow = TextOverflow.Ellipsis) }
        j.about?.takeIf { it.isNotBlank() }?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = p.ink) }
        j.last?.let { l ->
            val tone = when (l.end) { "failed" -> DotTone.bad; "quiet" -> DotTone.ok; else -> DotTone.info }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Dot(tone, PartSize.sm)
                Text(WorkRules.lastText(l) + " · " + BotRules.whenText(l.at), style = MaterialTheme.typography.bodySmall,
                    color = if (l.end == "failed") p.danger else p.inkMuted, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            val small = PaddingValues(horizontal = 12.dp, vertical = 4.dp)
            OutlinedButton(onClick = { onAction("run-job", emptyMap()) }, enabled = enabled && !working && j.id != null, contentPadding = small) {
                Icon(Icons.Filled.PlayArrow, null, Modifier.size(16.dp)); Spacer(Modifier.width(4.dp)); Text(tr("Run now"))
            }
            OutlinedButton(onClick = { onAction(if (paused) "resume-job" else "pause-job", emptyMap()) }, enabled = enabled && j.id != null, contentPadding = small) {
                Icon(if (paused) Icons.Filled.Refresh else Glyphs.Pause, null, Modifier.size(16.dp)); Spacer(Modifier.width(4.dp)); Text(if (paused) tr("Resume") else tr("Pause"))
            }
            var edit by remember { mutableStateOf(false) }
            var delete by remember { mutableStateOf(false) }
            var title by remember { mutableStateOf("") }
            BotActions(enabled && !j.id.isNullOrBlank()) { close ->
                DropdownMenuItem(text = { Text(tr("Rename")) }, onClick = { close(); title = j.title.orEmpty(); edit = true })
                DropdownMenuItem(text = { Text(tr("Delete"), color = p.danger) }, onClick = { close(); delete = true })
            }
            if (edit) AlertDialog(
                onDismissRequest = { edit = false }, title = { Text(tr("Name of this schedule")) },
                text = { OutlinedTextField(title, { title = it.take(48) }, singleLine = true) },
                confirmButton = { TextButton(onClick = { edit = false; onAction("schedule-title", mapOf("title" to title)) }) { Text(tr("Rename")) } },
                dismissButton = { TextButton(onClick = { edit = false }) { Text(tr("Cancel")) } },
            )
            if (delete) AlertDialog(
                onDismissRequest = { delete = false }, title = { Text(n ?: BotRules.cronWords(j.cron)) },
                confirmButton = { TextButton(onClick = { delete = false; onAction("unschedule", emptyMap()) }) { Text(tr("Delete"), color = p.danger) } },
                dismissButton = { TextButton(onClick = { delete = false }) { Text(tr("Cancel")) } },
            )
            if (busy) ShimmerMark(size = 16.dp)
        }
    }
}

@Composable
private fun LevelPicker(level: Int, onPick: (Int) -> Unit) {
    val p = LocalPalette.current
    var open by remember { mutableStateOf(false) }
    Box {
        Row(Modifier.fillMaxWidth().clickable { open = true }.padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(tr("Level"), modifier = Modifier.weight(1f))
            // i18n-ignore: the number and BotRules' level name (translated there)
            Text("$level · ${BotRules.LEVELS.getOrElse(level) { "" }}", color = p.inkMuted)
            Disclosure(open)
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            BotRules.LEVELS.forEachIndexed { i, l -> DropdownMenuItem(text = { Text("$i · $l") }, onClick = { open = false; onPick(i) }) }
        }
    }
}

@Composable
internal fun BotActions(enabled: Boolean, content: @Composable (() -> Unit) -> Unit) {
    var open by remember { mutableStateOf(false) }
    val more = tr("More")
    Box {
        IconButton(onClick = { open = true }, enabled = enabled, modifier = Modifier.semantics { contentDescription = more }) {
            Text("⋯", style = MaterialTheme.typography.titleLarge)
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) { content { open = false } }
    }
}
