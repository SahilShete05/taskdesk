package dev.taskdesk.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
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
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.I18n
import dev.taskdesk.mobile.SettingsTree
import dev.taskdesk.mobile.api.AdminPerson
import dev.taskdesk.mobile.api.BrowserRoutes
import dev.taskdesk.mobile.api.ChannelStatus
import dev.taskdesk.mobile.api.ChatSummary
import dev.taskdesk.mobile.api.FeatureSettingsView
import dev.taskdesk.mobile.api.MemoryImport
import dev.taskdesk.mobile.api.MemoryNote
import dev.taskdesk.mobile.api.MemoryNoteMeta
import dev.taskdesk.mobile.api.MemoryState
import dev.taskdesk.mobile.api.NameAnswer
import dev.taskdesk.mobile.api.PeopleAdmin
import dev.taskdesk.mobile.api.PersonAdded
import dev.taskdesk.mobile.api.PersonRemoved
import dev.taskdesk.mobile.api.PersonRole
import dev.taskdesk.mobile.api.PersonRef
import dev.taskdesk.mobile.api.SecretChecked
import dev.taskdesk.mobile.api.SecretRow
import dev.taskdesk.mobile.api.SecretSaved
import dev.taskdesk.mobile.api.SecretValue
import dev.taskdesk.mobile.api.SecretsPage
import dev.taskdesk.mobile.api.SensitiveSites
import dev.taskdesk.mobile.api.HomeIpStatus
import dev.taskdesk.mobile.api.WebhookCreated
import dev.taskdesk.mobile.api.WebhookItem
import dev.taskdesk.mobile.api.WebhookUpdated
import dev.taskdesk.mobile.api.WebhooksPage
import dev.taskdesk.mobile.api.WhatsAppInvite
import dev.taskdesk.mobile.api.WhatsAppStatus
import dev.taskdesk.mobile.api.WhatsAppSummary
import dev.taskdesk.mobile.api.json
import dev.taskdesk.mobile.api.GithubAppRule
import dev.taskdesk.mobile.api.GithubAppState
import dev.taskdesk.mobile.api.GithubDevice
import dev.taskdesk.mobile.tr
import dev.taskdesk.mobile.vault.Note
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import dev.taskdesk.mobile.secure.Auth
import dev.taskdesk.mobile.secure.Cancelled
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

// Settings › Memory, GitHub, Messenger apps (with WhatsApp, Telegram, Slack, Discord and Email as its pages), Keys, Webhooks, Agent
// browser and Team, and the module switches on top of their pages: the web's pages (web/App.tsx featureSwitch, Memory.tsx, Messenger.tsx, WhatsApp.tsx,
// Secrets.tsx, Webhooks.tsx, AgentBrowser.tsx, People.tsx) with their calls (web/api.ts) and blocks in the spec's order
// (web/settings.cases.json, SettingsTree.kt). Keys shows whether a key is set, its level and check; its value only on
// Show (a key that fills at once, after fingerprint, face or the screen lock: secure/Keys.kt Auth), until Hide or the
// app leaves the front, and Copy puts it on the clipboard marked sensitive for 60 s (Passwords.kt copySecret).

/** A raw call to the phone listener (SettingsActions.call): the answer's JSON text; throws with the server's words. */
internal typealias SettingsCall = suspend (String, String, Map<String, Any?>?) -> String

internal suspend inline fun <reified T> SettingsCall.read(path: String): T = json.decodeFromString(this(path, "GET", null))
internal suspend inline fun <reified T> SettingsCall.send(path: String, body: Map<String, Any?>? = emptyMap(), method: String = "POST"): T =
    json.decodeFromString(this(path, method, body))

/** The person's own settings the phone reads and changes (routes/settings.ts personalView): features and the memory mode
 *  among them; the web saves the same keys through POST /api/settings. */
private const val PERSONAL = "/api/settings/personal"

private fun enc(s: String): String = java.net.URLEncoder.encode(s, "UTF-8").replace("+", "%20")
private fun failed(e: Throwable) = Note(false, e.message ?: tr("Failed."))

// ---- Shared bits ----

/** A block's title (the spec's `title`), or a little room for the block without one. */
@Composable
private fun Block(title: String) = if (title.isEmpty()) Spacer8() else Head(tr(title))

/** A row with a label (and a line under it) and its controls on the right. */
@Composable
private fun LabeledRow(label: String, sub: String? = null, mono: Boolean = false, controls: @Composable () -> Unit = {}) {
    val p = LocalPalette.current
    Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 8.dp, top = 6.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f).padding(end = 8.dp)) {
            Text(label, color = p.ink, fontFamily = if (mono) FontFamily.Monospace else null, maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (!sub.isNullOrEmpty()) Text(sub, style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) { controls() }
    }
}

/** A text field across the row. */
@Composable
private fun Field(value: String, onChange: (String) -> Unit, label: String, placeholder: String? = null, secret: Boolean = false, mono: Boolean = false, enabled: Boolean = true, keyboard: KeyboardType = KeyboardType.Text, singleLine: Boolean = true, onDone: (() -> Unit)? = null) {
    OutlinedTextField(
        value = value, onValueChange = onChange, label = { Text(label) }, placeholder = placeholder?.let { { Text(it) } },
        singleLine = singleLine, enabled = enabled,
        visualTransformation = if (secret) PasswordVisualTransformation() else VisualTransformation.None,
        textStyle = if (mono) MaterialTheme.typography.bodyMedium.copy(fontFamily = FontFamily.Monospace) else MaterialTheme.typography.bodyLarge,
        keyboardOptions = KeyboardOptions(keyboardType = if (secret) KeyboardType.Password else keyboard, autoCorrectEnabled = false, imeAction = if (onDone != null) ImeAction.Done else ImeAction.Default),
        keyboardActions = KeyboardActions(onDone = { onDone?.invoke() }),
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp),
    )
}

/** A step of a list of steps; a step with links opens them. */
private class Step(val text: String, val links: List<Pair<String, String>> = emptyList())

@Composable
private fun Steps(steps: List<Step>, open: (String) -> Unit) {
    val p = LocalPalette.current
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        steps.forEachIndexed { i, s ->
            Row {
                Text("${i + 1}.", color = p.inkFaint, modifier = Modifier.padding(end = 8.dp))
                Column {
                    Text(s.text, color = p.ink, style = MaterialTheme.typography.bodyMedium)
                    s.links.forEach { (label, url) -> Text(label, color = p.info, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.clickable { open(url) }.padding(vertical = 2.dp)) }
                }
            }
        }
    }
}

/** A big code to type or send (a link code, a pairing code, an invite link). */
@Composable
private fun CodeBox(code: String, onCopy: (() -> Unit)? = null) {
    val p = LocalPalette.current
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(code, color = p.ink, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
        if (onCopy != null) TextButton(onClick = onCopy) { Text(tr("Copy")) }
    }
}

/** A dropdown of choices on a row: the current one's label on the right. */
@Composable
private fun PickRow(title: String, value: String, choices: List<Pair<String, String>>, enabled: Boolean = true, onPick: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        SettingsRow(title, value = choices.firstOrNull { it.first == value }?.second ?: value, chevron = false, enabled = enabled) { open = true }
        DropdownMenu(open, { open = false }, modifier = Modifier.align(Alignment.TopEnd)) {
            choices.forEach { (id, label) ->
                DropdownMenuItem(text = { Text(label, fontWeight = if (id == value) FontWeight.SemiBold else null) }, onClick = { open = false; if (id != value) onPick(id) })
            }
        }
    }
}

/** A Settings page whose content scrolls as one column. */
@Composable
private fun ColumnPage(title: String, onBack: () -> Unit, actions: @Composable () -> Unit = {}, content: @Composable () -> Unit) {
    SettingsPage(title, onBack, actions) { pad ->
        Column(Modifier.padding(pad).fillMaxSize().verticalScroll(rememberScrollState())) {
            content()
            Spacer8()
            Spacer8()
        }
    }
}

// ---- Module switches (web/features.ts), each on top of its own domain ----

/** The modules (web/features.ts FEATURES): id, label (the spec's row), what it does. Inbox is under App › Advanced, the others sit on top of their page: Developer tools in App, Personal assistant in Chat
 *  apps, Passwords in Passwords and keys, Computer use in Your computer. */
private val FEATURES = mapOf(
    "inbox" to (SettingsTree.App.INBOX to "Experimental beta. Not ready to use. Agents sort incoming mail and chats and draft replies."), // i18n-ignore: translated where shown
    "developer" to (SettingsTree.App.DEVELOPER to "Folders and branches on New chat, the terminal, code changes, places, the machine list and model details"), // i18n-ignore: translated where shown
    "assistant" to (SettingsTree.Chats.ASSISTANT to "Talk to your agent from WhatsApp, Telegram, Slack, Discord or email"), // i18n-ignore: translated where shown
    "passwords" to (SettingsTree.Passwords.MODULE to "Taskdesk's own vaults: logins, cards and passkeys for agents and your phone"), // i18n-ignore: translated where shown
    "computerUse" to (SettingsTree.Mac.COMPUTER_USE to "Agents use apps on your computer in the background (Cua Driver); the computer asks for its permissions once"), // i18n-ignore: translated where shown
)

/** Whether the personal assistant is in use: a linked messenger or its chat (the web's `featureUse.assistant`). */
private fun assistantInUse(wa: WhatsAppSummary?, chat: ChatSummary?): Boolean =
    wa?.linked == true || chat?.channels?.any { it.linked } == true || chat?.taskId != null

/** Whether a module is in use without the person's own switch (the web's `featureUse`). */
private suspend fun featureInUse(call: SettingsCall, id: String, s: FeatureSettingsView): Boolean = when (id) {
    "inbox" -> s.inboxUsed == true
    "developer" -> s.gitSeen == true
    "computerUse" -> true
    "passwords" -> {
        val pw = runCatching { json.parseToJsonElement(call("/api/passwords", "GET", null)).jsonObject }.getOrNull()
        pw != null && ((pw["vaults"] as? JsonArray)?.size ?: 0) + ((pw["connected"] as? JsonArray)?.size ?: 0) > 0 && pw["available"]?.toString() != "false"
    }
    "assistant" -> assistantInUse(runCatching { call.read<WhatsAppSummary>("/api/whatsapp") }.getOrNull(), runCatching { call.read<ChatSummary>("/api/chat") }.getOrNull())
    else -> false
}

/**
 * A module's switch (web/features.ts): off until in use or as the person set it (`featureOn`); a change saves
 * `features` (POST /api/settings/personal). `onChange`: the module's new state, once the server took it.
 */
@Composable
internal fun FeatureSwitch(call: SettingsCall, id: String, offline: Boolean, onChange: (Boolean) -> Unit = {}) {
    val (label, about) = FEATURES[id] ?: return
    val scope = rememberCoroutineScope()
    var set by remember { mutableStateOf<Map<String, Boolean>?>(null) }
    var used by remember { mutableStateOf(false) }
    var note by remember { mutableStateOf<Note?>(null) }
    LaunchedEffect(id) {
        runCatching { call.read<FeatureSettingsView>(PERSONAL) }
            .onSuccess { s -> used = featureInUse(call, id, s); set = s.features }
            .onFailure { note = failed(it) }
    }
    NoteRow(note)
    val own = set ?: return
    val mine = own[id]
    val on = mine ?: used
    val state = when {
        mine != null -> tr("Set by you")
        used -> when (id) { "developer" -> tr("On by itself: a chat ran in a git folder"); "computerUse" -> tr("On until you turn it off"); else -> tr("On by itself: in use") }
        id == "developer" -> tr("Off until a chat runs in a git folder")
        else -> tr("Off until you use it")
    }
    SwitchRow(tr(label), "${tr(about)}. $state", on, !offline) { v ->
        set = own + (id to v)
        scope.launch {
            runCatching { call.send<FeatureSettingsView>(PERSONAL, mapOf("features" to mapOf(id to v))) }
                .onSuccess { set = it.features; onChange(it.features[id] ?: v) }.onFailure { set = own; note = failed(it) }
        }
    }
}

// ---- Memory ----

private val MEMORY_MODES = listOf(
    Triple("taskdesk", "Taskdesk memory", "One memory for every model: Claude Code, Codex, Antigravity and local models read and write the same notes, also after a switch"), // i18n-ignore: translated where shown
    Triple("native", "Each model its own", "Each agent keeps its own memory, if it has one; Taskdesk adds none"), // i18n-ignore: translated where shown
    Triple("off", "Off", "No memory: agents start every chat without notes"), // i18n-ignore: translated where shown
)
private val MEMORY_TYPES = listOf("user", "feedback", "project", "reference")

/** The notes that match the search words (all words, in name, description or type) and the type filter ("all" or a
 *  type), newest first (web filterNotes). */
internal fun filterNotes(notes: List<MemoryNoteMeta>, q: String, type: String = "all"): List<MemoryNoteMeta> {
    val words = q.lowercase().split(Regex("\\s+")).filter { it.isNotEmpty() }
    return notes.filter { n -> (type == "all" || n.type == type) && words.all { w -> "${n.name} ${n.description} ${n.type ?: ""}".lowercase().contains(w) } }.sortedByDescending { it.mtimeMs }
}

/** The type filter shows from this many notes on, as on the web (web/Memory.tsx NOTES_PAGE). */
internal const val MEMORY_FILTER_FROM = 12

private fun kb(b: Long): String = if (b < 1024) "$b B" else if (b < 10240) String.format(I18n.locale, "%.1f KB", b / 1024.0) else "${b / 1024} KB"

private fun shortDay(ms: Double): String {
    val d = java.time.Instant.ofEpochMilli(ms.toLong()).atZone(java.time.ZoneId.systemDefault())
    val pattern = if (d.year == java.time.LocalDate.now().year) "d MMM" else "d MMM yyyy" // i18n-ignore: a date pattern
    return java.time.format.DateTimeFormatter.ofPattern(pattern, I18n.locale).format(d)
}

/**
 * Settings › Memory: how agents remember (the mode), a new note, the notes with search (each opens to read, edit or
 * forget, with Undo), and under Advanced the import from Claude Code, notes to clean up and the trash.
 */
@Composable
internal fun MemoryPage(call: SettingsCall, offline: Boolean, onBack: () -> Unit) {
    val scope = rememberCoroutineScope()
    val M = SettingsTree.Memory
    var state by remember { mutableStateOf<MemoryState?>(null) }
    var note by remember { mutableStateOf<Note?>(null) }
    var q by remember { mutableStateOf("") }
    var type by remember { mutableStateOf("all") }
    var open by remember { mutableStateOf<String?>(null) }
    var adding by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var gone by remember { mutableStateOf<String?>(null) }
    suspend fun load() { runCatching { call.read<MemoryState>("/api/memory") }.onSuccess { state = it }.onFailure { note = failed(it) } }
    LaunchedEffect(Unit) { load() }
    fun act(block: suspend () -> Unit) = scope.launch { runCatching { block() }.onFailure { note = failed(it) } }
    ColumnPage(tr(SettingsTree.section("memory").key), onBack, actions = {
        if (state != null) TextButton(onClick = { adding = true }, enabled = !offline) { Text(tr("Add note")) }
    }) {
        NoteRow(note)
        val s = state ?: run { if (note == null) SkeletonRows(3); return@ColumnPage }
        Block("")
        PickRow(tr(M.HOW), s.setting, MEMORY_MODES.map { it.first to tr(it.second) }, enabled = !offline) { m ->
            act {
                call.send<JsonObject>(PERSONAL, mapOf("memory" to m))
                load()
                note = Note(true, when (m) { "taskdesk" -> tr("Every model now shares one memory, from its next turn."); "native" -> tr("Each model keeps its own memory from its next turn."); else -> tr("Memory is off from the next turn.") })
            }
        }
        SetFoot(tr(MEMORY_MODES.firstOrNull { it.first == s.setting }?.third ?: MEMORY_MODES[0].third))
        if (s.mode != s.setting) InfoRow(tr("This server"), tr("An admin set it to “{mode}” for everyone", "mode" to tr(MEMORY_MODES.firstOrNull { it.first == s.mode }?.second ?: "Off"))) // i18n-ignore: "Off" is translated by tr()

        if (adding) {
            Block(M.NEW_NOTE)
            NoteEditor(call, null, offline, onCancel = { adding = false }) { name ->
                adding = false; open = name; note = Note(true, tr("Saved \"{name}\".", "name" to name))
                scope.launch { load() }
            }
        }

        val shown = filterNotes(s.notes, q, type)
        Head(if (q.isNotBlank() || type != "all") tr("Notes · {n} of {total}", "n" to shown.size, "total" to s.notes.size) else tr(M.NOTES))
        Field(q, { q = it }, tr("Search notes"))
        // The type filter (web mem-filter): All and each type that has notes, with its count.
        if (s.notes.size > MEMORY_FILTER_FROM) {
            val types = listOf("all" to "${tr("All")} (${s.notes.size})") + MEMORY_TYPES.mapNotNull { t ->
                s.notes.count { it.type == t }.takeIf { it > 0 }?.let { c -> t to "${tr(t).replaceFirstChar { it.uppercase(I18n.locale) }} ($c)" }
            }
            PickRow(tr("Type"), type, types) { type = it }
        }
        SetFoot("${s.lint.notes} · ${kb(s.lint.bytes)} · ${tr("index {size}", "size" to kb(s.lint.indexBytes))} · ${s.dir}") // i18n-ignore: sizes and a path
        gone?.let { g ->
            LabeledRow(tr("Forgot “{name}”.", "name" to g)) {
                TextButton(onClick = { gone = null; act { call("/api/memory/notes/${enc(g)}/restore", "POST", emptyMap()); load(); note = Note(true, tr("\"{name}\" is back.", "name" to g)) } }) { Text(tr("Undo")) }
            }
        }
        if (shown.isEmpty()) Plain(if (s.notes.isNotEmpty()) tr("No note matches.") else tr("No notes yet. Agents save what you tell them to remember, and the nightly run adds what the day taught."))
        shown.forEach { n ->
            MemoryNoteRow(call, n, open == n.name, offline, onToggle = { open = if (open == n.name) null else n.name }, onNote = { note = it },
                onForget = { act { call("/api/memory/notes/${enc(n.name)}", "DELETE", null); open = null; gone = n.name; load() } },
                onSaved = { scope.launch { load() }; note = Note(true, tr("Saved \"{name}\".", "name" to n.name)) })
        }

        Head(tr(M.ADVANCED))
        LabeledRow(tr(M.IMPORT), tr("Bring in what Claude Code, Codex and Antigravity kept in their own memories (also runs every 6 hours)")) {
            OutlinedButton(onClick = {
                busy = true
                scope.launch {
                    runCatching { call.send<MemoryImport>("/api/memory/import") }
                        .onSuccess { r -> val k = r.imported.size + r.updated.size; note = Note(true, if (k == 0) tr("Nothing new in the models' own memories.") else if (k == 1) tr("{n} note imported from the models' own memories.", "n" to k) else tr("{n} notes imported from the models' own memories.", "n" to k)); load() }
                        .onFailure { note = failed(it) }
                    busy = false
                }
            }, enabled = !busy && !offline) { Text(if (busy) tr("Importing…") else tr("Import")) }
        }
        val l = s.lint
        val issues = listOfNotNull(
            l.duplicates.size.takeIf { it > 0 }?.let { if (it == 1) tr("{n} pair that look like duplicates", "n" to 1) else tr("{n} pairs that look like duplicates", "n" to it) },
            l.tooLong.size.takeIf { it > 0 }?.let { tr("{n} too long", "n" to it) },
            l.gonePaths.size.takeIf { it > 0 }?.let { tr("{n} with a path that is gone", "n" to it) },
            l.secrets?.size?.takeIf { it > 0 }?.let { tr("{n} with a secret", "n" to it) },
            if (l.indexOver) tr("the index is over 4 KB") else null,
        )
        if (issues.isNotEmpty()) LabeledRow(tr(M.CLEAN_UP), issues.joinToString(" · "))
        if (s.trash.isNotEmpty()) {
            LabeledRow(tr(M.TRASH), tr("Forgotten notes: bring one back with Restore. The trash keeps the last 200 for 180 days."))
            s.trash.take(8).forEach { t ->
                LabeledRow(t.name, dev.taskdesk.mobile.UsageRules.dateText(t.at)) {
                    if (s.notes.none { it.name == t.name }) TextButton(onClick = { act { call("/api/memory/notes/${enc(t.name)}/restore", "POST", emptyMap()); load(); note = Note(true, tr("\"{name}\" is back.", "name" to t.name)) } }, enabled = !offline) { Text(tr("Restore")) }
                }
            }
        }
    }
}

@Composable
private fun MemoryNoteRow(call: SettingsCall, n: MemoryNoteMeta, open: Boolean, offline: Boolean, onToggle: () -> Unit, onNote: (Note) -> Unit, onForget: () -> Unit, onSaved: () -> Unit) {
    val p = LocalPalette.current
    var full by remember(n.name) { mutableStateOf<MemoryNote?>(null) }
    var editing by remember(n.name) { mutableStateOf(false) }
    LaunchedEffect(open, n.mtimeMs) {
        if (!open) { editing = false; return@LaunchedEffect }
        runCatching { call.read<MemoryNote>("/api/memory/notes/${enc(n.name)}") }.onSuccess { full = it }.onFailure { onNote(failed(it)) }
    }
    Column(Modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth().clickable(onClick = onToggle).padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(tr(n.type ?: "note"), style = MaterialTheme.typography.labelSmall, color = p.inkFaint, modifier = Modifier.padding(end = 10.dp))
            Column(Modifier.weight(1f)) {
                Text(n.name, color = p.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(n.description, style = MaterialTheme.typography.bodySmall, color = p.inkFaint, maxLines = if (open) 4 else 1, overflow = TextOverflow.Ellipsis)
            }
            Text(shortDay(n.updated?.let { runCatching { java.time.LocalDate.parse(it.take(10)).atStartOfDay(java.time.ZoneId.systemDefault()).toInstant().toEpochMilli().toDouble() }.getOrNull() } ?: n.mtimeMs),
                style = MaterialTheme.typography.bodySmall, color = p.inkFaint, modifier = Modifier.padding(start = 8.dp))
        }
        val f = full
        if (open && f != null && !editing) {
            Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp)) {
                Text(f.body, color = p.ink, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall)
                val meta = listOfNotNull(f.source?.let { tr("from {source}", "source" to it) }, f.project?.let { tr("only in {project}", "project" to it) })
                if (meta.isNotEmpty()) Text(meta.joinToString(" · "), style = MaterialTheme.typography.bodySmall, color = p.inkFaint, modifier = Modifier.padding(top = 4.dp))
                Row {
                    TextButton(onClick = { editing = true }, enabled = !offline) { Text(tr("Edit")) }
                    TextButton(onClick = onForget, enabled = !offline) { Text(tr("Forget")) }
                }
            }
        }
        if (open && f != null && editing) NoteEditor(call, f, offline, onCancel = { editing = false }) { editing = false; onSaved() }
    }
}

/** The editor of one note (new or existing): type, one-line description, the text (web NoteEditor). */
@Composable
private fun NoteEditor(call: SettingsCall, note: MemoryNote?, offline: Boolean, onCancel: () -> Unit, onSaved: (String) -> Unit) {
    val scope = rememberCoroutineScope()
    var type by remember { mutableStateOf(note?.type?.takeIf { it in MEMORY_TYPES } ?: "user") }
    var description by remember { mutableStateOf(note?.description ?: "") }
    var body by remember { mutableStateOf(note?.body ?: "") }
    var err by remember { mutableStateOf<String?>(null) }
    var similar by remember { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        MEMORY_TYPES.forEach { t -> FilterChip(selected = type == t, onClick = { type = t }, label = { Text(tr(t)) }) }
    }
    Field(description, { description = it.take(200) }, tr("Description"), tr("One line: what it is and when it matters"))
    Field(body, { body = it }, tr("Text"), if (type == "feedback" || type == "project") tr("The fact. Then a line **Why:** with the reason.") else tr("The fact, in plain words."), singleLine = false)
    err?.let { NoteRow(Note(false, it)) }
    Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), horizontalArrangement = Arrangement.End) {
        TextButton(onClick = onCancel) { Text(tr("Cancel")) }
        Button(onClick = {
            err = null
            scope.launch {
                runCatching { call.send<NameAnswer>("/api/memory/notes", buildMap { note?.name?.let { put("name", it) }; put("type", type); put("description", description); put("body", body); if (similar) put("new", true) }) }
                    .onSuccess { onSaved(it.name) }
                    .onFailure { e -> err = e.message; if (e.message?.contains("nearly the same") == true) similar = true }
            }
        }, enabled = description.isNotBlank() && body.isNotBlank() && !offline) { Text(if (similar) tr("Save anyway") else tr("Save")) }
    }
}

// ---- Messenger apps ----

/** One messenger of Messenger apps: its page id, name, state ("Linked", …) and whether it needs the person. */
internal data class ChatApp(val id: String, val label: String, val state: String?, val warn: Boolean)

/** The words for WhatsApp's state (web waStateText). */
private fun waStateText(state: String, linked: Boolean, number: String?): Pair<String, Boolean> = when {
    state == "connected" -> tr("Linked") to false
    state == "linking" -> tr("Waiting for the scan") to false
    linked || number != null -> (if (state == "connecting") tr("Connecting…") else tr("Disconnected")) to true
    else -> tr("Not linked") to false
}

/** A phone number as WhatsApp keys it (web waNumber, the server's normalizeNumber): digits with the country code, else null. */
internal fun waNumber(raw: String): String? {
    var d = raw.filter { it in '0'..'9' || it == '+' }
    d = if (d.startsWith("+")) d.drop(1) else if (d.startsWith("00")) d.drop(2) else d
    d = d.filter { it in '0'..'9' }
    return d.takeIf { Regex("^[1-9][0-9]{6,14}$").matches(it) }
}

/** What Messenger apps shows: whether the personal assistant is on, and the messengers the server offers while it is. */
internal data class ChatApps(val assistant: Boolean, val apps: List<ChatApp>)

/**
 * The messengers Messenger apps lists (the web's `chatApps`): none while the personal assistant is off (its own switch on top
 * of the page, else in use), then WhatsApp where the server runs it and the other messengers the server offers. null
 * when the server does not answer (an older one): the section is left out.
 */
internal suspend fun loadChatApps(call: SettingsCall): ChatApps? {
    val features = runCatching { call.read<FeatureSettingsView>(PERSONAL) }.getOrNull() ?: return null
    val wa = runCatching { call.read<WhatsAppSummary>("/api/whatsapp") }.getOrNull()
    val chat = runCatching { call.read<ChatSummary>("/api/chat") }.getOrNull()
    if (!(features.features["assistant"] ?: assistantInUse(wa, chat))) return ChatApps(false, emptyList())
    val out = mutableListOf<ChatApp>()
    if (wa?.available == true) {
        val (text, bad) = waStateText(wa.state, wa.linked, wa.number)
        out += ChatApp("whatsapp", SettingsTree.Chats.WHATSAPP, text, wa.linked && bad)
    }
    val names = mapOf("telegram" to SettingsTree.Chats.TELEGRAM, "slack" to SettingsTree.Chats.SLACK, "discord" to SettingsTree.Chats.DISCORD, "email" to SettingsTree.Chats.EMAIL)
    names.forEach { (id, label) -> chat?.channels?.firstOrNull { it.id == id }?.let { c -> out += ChatApp(id, label, if (c.linked) tr("Linked") else null, false) } }
    return ChatApps(true, out)
}

/** Settings › Messenger apps: the Personal assistant switch on top, then one row per messenger, each opening its page (setup,
 *  link, who may write). `onChanged`: the switch changed, the list loads again. */
@Composable
internal fun ChatAppsPage(call: SettingsCall, apps: List<ChatApp>, offline: Boolean, onChanged: () -> Unit, onOpen: (String) -> Unit, onBack: () -> Unit) {
    ColumnPage(tr(SettingsTree.section("chats").key), onBack) {
        SetFoot(tr("Its own accounts on your messengers. It answers where you wrote last."))
        Block("")
        FeatureSwitch(call, "assistant", offline) { onChanged() }
        apps.forEach { a -> SettingsRow(tr(a.label), value = a.state?.takeIf { it != tr("Not linked") } ?: tr("Set up")) { onOpen(a.id) } }
    }
}

/** The line on top of every assistant channel page (web AssistantNote). */
@Composable
private fun AssistantNote(mail: Boolean) {
    val marks = arrayOf("title" to tr("Personal assistant channel."), "inbox" to tr("Inbox"))
    SetFoot(
        if (mail) tr("{title} The assistant has this mailbox for itself and writes here only with you and the people you allow. Not your own mailbox: agents that read your own mail and Slack and write drafts for you are set up in the {inbox} › Channels and style.", *marks)
        else tr("{title} The assistant has this account for itself and writes here only with you and the people you allow. Not your own accounts: agents that read your own mail and Slack and write drafts for you are set up in the {inbox} › Channels and style.", *marks),
    )
}

/** What differs per messenger (the web's MESSENGERS in web/Messenger.tsx). */
private class MessengerSpec(
    val label: String,
    val intro: String,
    val keys: List<KeyField>,
    val steps: (ChannelStatus) -> List<Step>,
    val linkTaps: Boolean,
    val botWord: (String) -> String,
    val idWord: String,
    val idPlaceholder: String,
    val connectTitle: String,
    val botTitle: String,
    val linkFirst: ((ChannelStatus) -> Step?)? = null,
    val email: Boolean = false,
)
private class KeyField(val name: String, val label: String, val placeholder: String, val text: Boolean = false, val optional: Boolean = false, val tip: String? = null)

private fun messenger(id: String): MessengerSpec? = when (id) {
    "telegram" -> MessengerSpec(
        label = SettingsTree.Chats.TELEGRAM,
        intro = tr("Talk to your personal assistant from Telegram. You make a Telegram bot of your own (free, one minute with @BotFather), connect it here, and link your Telegram account to it. The assistant answers there, with the same access as your chats."),
        keys = listOf(KeyField("token", tr("Bot token"), "123456789:AA…")),
        steps = { listOf(
            Step(tr("In Telegram, open {bot} and send {cmd}.", "bot" to "@BotFather", "cmd" to "/newbot"), listOf("@BotFather" to "https://t.me/BotFather")),
            Step(tr("Give it a name and a username that ends in “bot”.")),
            Step(tr("Copy the token BotFather sends and paste it here.")),
        ) },
        linkTaps = true, botWord = { "@$it" }, idWord = tr("Telegram user ID"), idPlaceholder = "123456789",
        connectTitle = tr("Connect a bot"), botTitle = tr("Bot"),
    )
    "slack" -> MessengerSpec(
        label = SettingsTree.Chats.SLACK,
        intro = tr("Talk to your personal assistant in a direct message in Slack. You add a small Slack app of your own to your workspace (two minutes, from the link below), connect it here, and link your Slack account to it. The assistant answers there, with the same access as your chats."),
        keys = listOf(KeyField("app", tr("App-level token"), "xapp-1-…"), KeyField("bot", tr("Bot token"), "xoxb-…")),
        steps = { st -> listOf(
            Step(tr("{link} in Slack: pick your workspace, then Next and Create.", "link" to tr("Create the Taskdesk app")), listOfNotNull(st.manifest?.let { tr("Create the Taskdesk app") to it })),
            Step(tr("Basic Information › App-Level Tokens › {generate}: any name, add the scope {scope}, Generate. Paste the {prefix} token below.", "generate" to "Generate Token and Scopes", "scope" to "connections:write", "prefix" to "xapp-")),
            Step(tr("Install App › {install} › Allow. Paste the Bot User OAuth Token ({prefix}) below.", "install" to "Install to your workspace", "prefix" to "xoxb-")),
        ) },
        linkTaps = false, botWord = { "@$it" }, idWord = tr("Slack member ID"), idPlaceholder = "U012AB3CD",
        connectTitle = tr("Connect a Slack app"), botTitle = tr("App"),
    )
    "discord" -> MessengerSpec(
        label = SettingsTree.Chats.DISCORD,
        intro = tr("Talk to your personal assistant in a direct message in Discord. You make a Discord bot of your own (free, two minutes in Discord's developer portal), connect it here, add it to one of your servers and link your Discord account to it. The assistant answers there, with the same access as your chats."),
        keys = listOf(KeyField("token", tr("Bot token"), "MTA…")),
        steps = { listOf(
            Step(tr("Open the {portal} and make a {app} (any name, e.g. Taskdesk).", "portal" to tr("Discord developer portal"), "app" to "New Application"), listOf(tr("Discord developer portal") to "https://discord.com/developers/applications?new_application=true")),
            Step(tr("Bot › turn off {public}, then {reset} › Copy, and paste it below.", "public" to "Public Bot", "reset" to "Reset Token")),
        ) },
        linkTaps = false, botWord = { "@$it" }, idWord = tr("Discord user ID"), idPlaceholder = "123456789012345678",
        connectTitle = tr("Connect a Discord bot"), botTitle = tr("Bot"),
        linkFirst = { st -> st.invite?.let { Step(tr("{link} (Discord lets you write to a bot only when you share a server),", "link" to tr("Add the bot to one of your servers")), listOf(tr("Add the bot to one of your servers") to it)) } },
    )
    "email" -> MessengerSpec(
        label = SettingsTree.Chats.EMAIL,
        intro = tr("Talk to your personal assistant by email. You give it a new mailbox of its own (at Gmail, iCloud, Fastmail, GMX, …), connect it here with an app password, and link your own address. The assistant answers your mails in the same thread, with the same access as your chats."),
        keys = listOf(
            KeyField("address", tr("Mailbox address"), "agent@example.com", text = true),
            KeyField("password", tr("App password"), "abcd efgh ijkl mnop", tip = tr("It stays on this server, readable only by Taskdesk")),
            KeyField("imapHost", tr("IMAP server"), tr("Optional: imap.example.com"), text = true, optional = true, tip = tr("Only for other providers (Gmail, iCloud, Fastmail, Yahoo, GMX and web.de need none); host or host:port")), // i18n-ignore: ids
            KeyField("smtpHost", tr("SMTP server"), tr("Optional: smtp.example.com"), text = true, optional = true, tip = tr("Only for other providers; host or host:port (465 by default)")), // i18n-ignore: ids
        ),
        steps = { listOf(
            Step(tr("Make a new mailbox for the assistant, or use a spare one (never your main one: the assistant reads every mail that comes in).")),
            Step(tr("Make an app password for it in the provider's security settings (Gmail: {gmail}, iCloud: {icloud}).", "gmail" to tr("App passwords"), "icloud" to tr("Sign-In and Security")),
                listOf(tr("App passwords") to "https://myaccount.google.com/apppasswords", tr("Sign-In and Security") to "https://account.apple.com/account/manage")),
            Step(tr("Type the address and paste the app password here. Outlook and Hotmail do not allow app passwords any more.")),
        ) },
        linkTaps = false, botWord = { it }, idWord = tr("Email address"), idPlaceholder = "you@example.com",
        connectTitle = tr("Connect a mailbox"), botTitle = tr("Mailbox"), email = true,
    )
    else -> null
}

/** The words for a messenger's state (web channelStateText). */
private fun channelStateText(s: ChannelStatus): String = when {
    s.bot == null -> tr("Not set up")
    s.state == "error" -> tr("Problem")
    s.state != "connected" -> tr("Connecting…")
    s.linked -> tr("Linked")
    else -> tr("Not linked yet")
}

/**
 * Settings › Messenger apps › Telegram, Slack, Discord or Email (web MessengerPage): connect the bot (its keys go to the
 * server, never back), link your own account with a one-time code, who may write, and adding one by ID.
 */
@Composable
internal fun MessengerPage(call: SettingsCall, id: String, offline: Boolean, openUrl: (String) -> Unit, onChanged: () -> Unit, onBack: () -> Unit) {
    val spec = messenger(id) ?: return
    val scope = rememberCoroutineScope()
    val clip = LocalClipboardManager.current
    val name = tr(spec.label)
    var st by remember { mutableStateOf<ChannelStatus?>(null) }
    var note by remember { mutableStateOf<Note?>(null) }
    var busy by remember { mutableStateOf(false) }
    var keys by remember { mutableStateOf(mapOf<String, String>()) }
    var add by remember { mutableStateOf("") }
    var confirm by remember { mutableStateOf(false) }
    suspend fun load() {
        runCatching { call.read<ChannelStatus>("/api/channels/$id") }.onSuccess { s ->
            val old = st
            st = when {
                old?.code != null && s.allow.size > old.allow.size -> { onChanged(); note = Note(true, tr("{name} linked.", "name" to name)); s }
                // The code is only in the answer to Link: keep it while it is valid.
                old?.code != null && (old.until ?: 0.0) > System.currentTimeMillis() -> s.copy(code = old.code, link = old.link, until = old.until)
                else -> s
            }
        }.onFailure { note = failed(it) }
    }
    LaunchedEffect(id) { load() }
    val polling = st?.let { it.code != null || (it.bot != null && it.state == "connecting") } == true
    LaunchedEffect(polling) { while (polling) { delay(2000); load() } }
    fun run(path: String, body: Map<String, Any?>? = emptyMap(), done: String? = null, after: () -> Unit = {}) {
        busy = true; note = null
        scope.launch {
            runCatching { call.send<ChannelStatus>(path, body) }
                .onSuccess { st = it; onChanged(); done?.let { d -> note = Note(true, d) }; after() }
                .onFailure { note = failed(it) }
            busy = false
        }
    }
    fun saveAllow(list: List<String>, after: () -> Unit = {}) = run("/api/channels/$id/allow", mapOf("ids" to list), tr("Saved who may write to the assistant."), after)
    val kind = if (spec.email) "mailbox" else if (id == "slack") "app" else "bot"
    ColumnPage(name, onBack) {
        val s = st ?: run { NoteRow(note); if (note == null) SkeletonRows(3); return@ColumnPage }
        InfoRow(name, channelStateText(s))
        SetFoot(spec.intro)
        AssistantNote(spec.email)
        if (s.bot == null) {
            Head(spec.connectTitle)
            Steps(spec.steps(s), openUrl)
            spec.keys.forEach { k ->
                Field(keys[k.name] ?: "", { v -> keys = keys + (k.name to v) }, k.label, k.placeholder, secret = !k.text, mono = true, enabled = !busy)
            }
            val filled = spec.keys.all { it.optional || !keys[it.name].isNullOrBlank() }
            SetFoot(tr("It stays on this server, readable only by Taskdesk"))
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), horizontalArrangement = Arrangement.End) {
                Button(onClick = { run("/api/channels/$id/setup", spec.keys.associate { it.name to (keys[it.name] ?: "").trim() }, tr("{name} connected.", "name" to name)) { keys = emptyMap() } }, enabled = filled && !busy && !offline) {
                    Text(if (busy) tr("Connecting…") else tr("Connect"))
                }
            }
        } else {
            Head(spec.botTitle)
            LabeledRow(spec.botWord(s.bot) + (s.team?.let { " · $it" } ?: ""), mono = true, sub = if (s.state == "connected") tr("Connected") else if (s.state == "error") tr("Problem") else tr("Connecting…")) {
                TextButton(onClick = { confirm = true }, enabled = !busy && !offline) { Text(tr("Disconnect")) }
            }
            s.error?.let { NoteRow(Note(false, it)) }

            Head(if (spec.email) tr("Link your address") else tr("Link your account"))
            if (s.code != null) {
                val minutes = s.until?.let { maxOf(1, Math.round((it - System.currentTimeMillis()) / 60000).toInt()) } ?: 0
                val bot = spec.botWord(s.bot)
                val first = when {
                    spec.email -> tr("From your own address, write a mail to {address} with this code (as the subject or the text):", "address" to bot)
                    s.link != null && spec.linkTaps -> tr("Open {bot} in {name} and tap Start, or send it this code:", "bot" to bot, "name" to name)
                    spec.linkTaps -> tr("Open {bot} in {name} or send it this code:", "bot" to bot, "name" to name)
                    else -> tr("Open {bot} in {name} and send it this code in a direct message:", "bot" to bot, "name" to name)
                }
                Steps(listOfNotNull(
                    spec.linkFirst?.invoke(s),
                    Step(first, listOfNotNull(s.link?.let { bot to it })),
                    Step(tr("This page shows “Linked” by itself. The code works for {n} min.", "n" to minutes)),
                ), openUrl)
                CodeBox(s.code) { clip.setText(AnnotatedString(s.code)) }
            } else {
                SetFoot(if (spec.email) tr("Links the address you send the code from. Do it once per address.") else tr("Links the {name} account you send the code from. Do it once per account.", "name" to name))
                Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp)) {
                    val label = if (s.allow.isNotEmpty()) (if (spec.email) tr("Link another address") else tr("Link another account")) else if (spec.email) tr("Link my address") else tr("Link my {name}", "name" to name)
                    Button(onClick = { run("/api/channels/$id/link") }, enabled = !busy && s.state == "connected" && !offline) { Text(label) }
                }
            }

            Head(tr("Who may write to the assistant"))
            if (s.allow.isEmpty()) Plain(tr("Nobody yet: link your account above."))
            s.allow.forEach { a ->
                LabeledRow(listOfNotNull(s.names?.get(a), a).joinToString(" "), sub = spec.idWord) {
                    TextButton(onClick = { saveAllow(s.allow - a) }, enabled = !busy && !offline) { Text(tr("Remove")) }
                }
            }

            Head(tr("Advanced"))
            Field(add, { add = it }, if (spec.email) tr("Add an address") else tr("Add an account by ID"), spec.idPlaceholder, mono = true, onDone = { if (add.isNotBlank()) saveAllow(s.allow + add.trim()) { add = "" } })
            SetFoot(tr("A {id}; linking with a code is easier", "id" to spec.idWord))
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), horizontalArrangement = Arrangement.End) {
                OutlinedButton(onClick = { saveAllow(s.allow + add.trim()) { add = "" } }, enabled = add.isNotBlank() && !busy && !offline) { Text(tr("Add")) }
            }
        }
        NoteRow(note)
        Head(tr("Privacy"))
        val env = "TASKDESK_${id.uppercase()}=off"
        SetFoot(when (kind) {
            "mailbox" -> tr("Messages go through your mail provider's servers to your mailbox, and from there to this server; its app password and the chat log stay in Taskdesk's data folder here. Use one chat: the messengers share one assistant chat, which answers where you wrote last. An admin turns {name} off for the whole server with {env}.", "name" to name, "env" to env)
            "app" -> tr("Messages go through {name}'s servers to your app, and from there to this server; its tokens and the chat log stay in Taskdesk's data folder here. Use one chat: the messengers share one assistant chat, which answers where you wrote last. An admin turns {name} off for the whole server with {env}.", "name" to name, "env" to env)
            else -> tr("Messages go through {name}'s servers to your bot, and from there to this server; its token and the chat log stay in Taskdesk's data folder here. Use one chat: the messengers share one assistant chat, which answers where you wrote last. An admin turns {name} off for the whole server with {env}.", "name" to name, "env" to env)
        })
    }
    if (confirm) {
        val what = when (kind) { "mailbox" -> tr("the mailbox's app password"); "app" -> tr("the app's token"); else -> tr("the bot's token") }
        AlertDialog(
            onDismissRequest = { confirm = false },
            text = { Text(tr("Disconnect {name}? Taskdesk forgets {what} and who may write. Connect it again any time.", "name" to name, "what" to what)) },
            confirmButton = { TextButton(onClick = { confirm = false; run("/api/channels/$id/unlink", done = tr("{name} disconnected.", "name" to name)) }) { Text(tr("Disconnect")) } },
            dismissButton = { TextButton(onClick = { confirm = false }) { Text(tr("Cancel")) } },
        )
    }
}

/** A data: URL image (WhatsApp's QR code) as a bitmap; null when it is none. */
private fun dataImage(url: String?): androidx.compose.ui.graphics.ImageBitmap? {
    val b64 = url?.substringAfter("base64,", "")?.takeIf { it.isNotEmpty() } ?: return null
    return runCatching { val bytes = android.util.Base64.decode(b64, android.util.Base64.DEFAULT); android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap() }.getOrNull()
}

/**
 * Settings › Messenger apps › WhatsApp (web WhatsAppPage): link a number of its own (QR code or a code by phone number),
 * unlink it, share it with another person of the server, and who may write.
 */
@Composable
internal fun WhatsAppPage(call: SettingsCall, me: dev.taskdesk.mobile.api.Me?, offline: Boolean, onChanged: () -> Unit, onBack: () -> Unit) {
    val scope = rememberCoroutineScope()
    val clip = LocalClipboardManager.current
    var st by remember { mutableStateOf<WhatsAppStatus?>(null) }
    var note by remember { mutableStateOf<Note?>(null) }
    var busy by remember { mutableStateOf(false) }
    var phone by remember { mutableStateOf("") }
    var byCode by remember { mutableStateOf(false) }
    var add by remember { mutableStateOf("") }
    var mine by remember { mutableStateOf("") }
    var second by remember { mutableStateOf(false) }
    var confirm by remember { mutableStateOf(false) }
    var others by remember { mutableStateOf<List<PersonRef>>(emptyList()) }
    suspend fun load() {
        runCatching { call.read<WhatsAppStatus>("/api/whatsapp/status") }.onSuccess { s -> if (st?.state != "connected" && s.state == "connected") onChanged(); st = s }.onFailure { note = failed(it) }
    }
    LaunchedEffect(Unit) {
        load()
        if (me?.multiplayer == true) others = runCatching { call.read<List<PersonRef>>("/api/people") }.getOrNull().orEmpty().filter { it.id != me.person }
    }
    val polling = st?.state == "linking" || st?.state == "connecting"
    LaunchedEffect(polling) { while (polling) { delay(2000); load() } }
    fun run(path: String, body: Map<String, Any?>? = emptyMap(), done: String? = null, after: () -> Unit = {}) {
        busy = true; note = null
        scope.launch {
            runCatching { call.send<WhatsAppStatus>(path, body) }
                .onSuccess { st = it; onChanged(); done?.let { d -> note = Note(true, d) }; after() }
                .onFailure { note = failed(it) }
            busy = false
        }
    }
    fun saveAllow(list: List<String>, after: () -> Unit = {}) = run("/api/whatsapp/allow", mapOf("numbers" to list), tr("Saved who may write to the assistant."), after)
    fun saveMine() {
        val n = waNumber(mine)
        if (n == null) { note = Note(false, tr("Write your number with its country code, e.g. +1 555 0100.")); return }
        saveAllow(listOf(n)) { mine = "" }
    }
    // The person's own WhatsApp (the number they write from) can never be the linked one; the server refuses it too.
    fun link(allow: List<String>) {
        val n = if (byCode) waNumber(phone) else null
        if (n != null && n in allow) { note = Note(false, tr("That is your own WhatsApp number. Link the second WhatsApp with its own number instead.")); return }
        run("/api/whatsapp/link", mapOf("phone" to if (byCode) phone else null))
    }
    ColumnPage(SettingsTree.Chats.WHATSAPP, onBack) {
        val s = st ?: run { NoteRow(note); if (note == null) SkeletonRows(3); return@ColumnPage }
        val linked = s.state == "connected" || s.number != null
        val (stateText, _) = waStateText(s.state, linked, s.number)
        InfoRow(SettingsTree.Chats.WHATSAPP, stateText)
        SetFoot(tr("Talk to your personal assistant from WhatsApp.") + " " + tr("Give Taskdesk a WhatsApp number of its own (a second SIM, an eSIM or a WhatsApp Business number) and link it here. Then you write to that number from your own WhatsApp: the assistant answers there, with the same access as your chats."))
        AssistantNote(false)
        when {
            s.line != null -> {
                Head(tr("Your chat"))
                LabeledRow(tr("Runs on the number of"), sub = tr("Someone on this server shares their linked number with you; your messages go to your own agent")) { Text(s.line, fontFamily = FontFamily.Monospace, color = LocalPalette.current.ink) }
            }
            linked -> {
                Head(tr("Linked number"))
                LabeledRow(s.number?.let { "+$it" } ?: "—", sub = stateText, mono = true) { // i18n-ignore: a dash
                    TextButton(onClick = { confirm = true }, enabled = !busy && !offline) { Text(tr("Unlink")) }
                }
            }
            s.allow.isEmpty() -> {
                Head(tr("Step 1: Your own WhatsApp number"))
                Field(mine, { mine = it }, tr("Your WhatsApp number"), "+1 555 0100", keyboard = KeyboardType.Phone, onDone = { if (mine.isNotBlank()) saveMine() })
                Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), horizontalArrangement = Arrangement.End) {
                    Button(onClick = { saveMine() }, enabled = mine.isNotBlank() && !busy && !offline) { Text(tr("Continue")) }
                }
                SetFoot(tr("The number you use WhatsApp with every day. You write to the assistant from it, so it stays as it is and is never linked to Taskdesk."))
            }
            else -> {
                val own = s.allow.joinToString(", ") { "+$it" }
                val linking = s.state == "linking"
                Head(tr("Step 2: A second WhatsApp for Taskdesk"))
                Plain(tr("Do not link your own WhatsApp ({number}). A WhatsApp account cannot chat with itself: Taskdesk needs a WhatsApp account of its own, with a second number.", "number" to own))
                Steps(
                    listOf(
                        Step(tr("Get a second number: a second SIM, an eSIM or a prepaid number.")),
                        Step(tr("Install WhatsApp Business as a second app on your phone. It runs next to your normal WhatsApp.")),
                        Step(tr("Register WhatsApp Business with the second number. It stays empty: it is the assistant's account.")),
                        Step(tr("Link that account below, never your own WhatsApp.")),
                    ),
                    {},
                )
                Row(
                    Modifier.fillMaxWidth().clickable(enabled = !linking) { second = !second }.padding(horizontal = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    androidx.compose.material3.Checkbox(checked = second || linking, onCheckedChange = { second = it }, enabled = !linking)
                    Text(tr("I set up a second WhatsApp with another number, not {number}", "number" to own), color = LocalPalette.current.ink, style = MaterialTheme.typography.bodyMedium)
                }
                if (!second && !linking) s.error?.let { NoteRow(Note(false, it)) }
                if (second || linking) {
                    Head(tr("Step 3: Link the second WhatsApp"))
                    if (!linking) {
                        PickRow(tr("How"), if (byCode) "code" else "qr", listOf("qr" to tr("QR code"), "code" to tr("Code by phone number"))) { byCode = it == "code" }
                        if (byCode) Field(phone, { phone = it }, tr("The second number"), "+1 555 0100", keyboard = KeyboardType.Phone)
                        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp)) {
                            Button(onClick = { link(s.allow) }, enabled = !busy && !offline && (!byCode || phone.isNotBlank())) {
                                Text(if (busy) tr("Starting…") else if (byCode) tr("Get the code") else tr("Show the QR code"))
                            }
                        }
                    } else {
                        if (s.code != null) {
                            Steps(listOf(Step(tr("Open the second WhatsApp (WhatsApp Business), not your own: Settings › Linked devices › Link a device.")), Step(tr("Tap “Link with phone number instead” and type this code:"))), {})
                            CodeBox(s.code) { clip.setText(AnnotatedString(s.code)) }
                        } else {
                            dataImage(s.qr)?.let { img ->
                                Box(Modifier.fillMaxWidth().padding(8.dp), contentAlignment = Alignment.Center) {
                                    androidx.compose.foundation.Image(img, tr("WhatsApp link QR code"), modifier = Modifier.padding(8.dp).fillMaxWidth(0.7f).background(androidx.compose.ui.graphics.Color.White))
                                }
                            } ?: SkeletonRows(3)
                            Steps(listOf(Step(tr("Open the second WhatsApp (WhatsApp Business), not your own.")), Step(tr("Settings › Linked devices › Link a device.")), Step(tr("Scan this code. This page turns to “Linked” by itself."))), {})
                        }
                        TextButton(onClick = { run("/api/whatsapp/unlink") }, enabled = !busy, modifier = Modifier.padding(horizontal = 8.dp)) { Text(tr("Cancel")) }
                    }
                    SetFoot(tr("Taskdesk shows up on the phone as a linked device (like WhatsApp Web), named “Taskdesk”. You can remove it there any time: Settings › Linked devices."))
                    s.error?.let { NoteRow(Note(false, it)) }
                }
            }
        }
        if (s.line == null && linked && others.isNotEmpty()) ShareLine(call, s.number, others, offline)
        if (s.line == null && (linked || s.allow.isNotEmpty())) {
            Head(tr("Who may write to the assistant"))
            s.allow.forEach { n ->
                LabeledRow("+$n", mono = true) { TextButton(onClick = { saveAllow(s.allow - n) }, enabled = !busy && !offline) { Text(tr("Remove")) } }
            }
            Field(add, { add = it }, tr("Add a number"), "+1 555 0100", keyboard = KeyboardType.Phone, onDone = { if (add.isNotBlank()) saveAllow(s.allow + add.trim()) { add = "" } })
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), horizontalArrangement = Arrangement.End) {
                OutlinedButton(onClick = { saveAllow(s.allow + add.trim()) { add = "" } }, enabled = add.isNotBlank() && !busy && !offline) { Text(tr("Add")) }
            }
            if (s.allow.isEmpty()) SetFoot(tr("Nobody yet: add your own WhatsApp number, with the country code."))
        }
        NoteRow(note)
        Head(tr("Privacy"))
        LabeledRow(tr("Agent's folder for this chat"), sub = s.notes, mono = false)
        SetFoot(tr("Linking uses the WhatsApp Web protocol through an unofficial library (Baileys), not a WhatsApp business API. WhatsApp may limit or block numbers that act like bots, so use a number of its own, not your main one. The link keys and the chat log stay on this server, in Taskdesk's data folder. An admin turns WhatsApp off for the whole server with {env}.", "env" to "TASKDESK_WHATSAPP=off"))
    }
    if (confirm) {
        AlertDialog(
            onDismissRequest = { confirm = false },
            text = { Text(tr("Unlink WhatsApp? Taskdesk logs out as a linked device of that number. Link it again any time.")) },
            confirmButton = { TextButton(onClick = { confirm = false; run("/api/whatsapp/unlink", done = tr("WhatsApp unlinked.")) }) { Text(tr("Unlink")) } },
            dismissButton = { TextButton(onClick = { confirm = false }) { Text(tr("Cancel")) } },
        )
    }
}

/** Share this number: a one-time code (24 h) for another person of this server (web ShareLine). */
@Composable
private fun ShareLine(call: SettingsCall, number: String?, others: List<PersonRef>, offline: Boolean) {
    val scope = rememberCoroutineScope()
    var who by remember { mutableStateOf("") }
    var made by remember { mutableStateOf<Pair<String, WhatsAppInvite>?>(null) }
    var err by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    Head(tr("Share this number"))
    SetFoot(tr("Another person of this server writes to their own agent through your number. Their messages never reach yours."))
    PickRow(tr("Invite"), who, others.map { it.id to it.name }.let { if (who.isEmpty()) listOf("" to tr("Pick a person")) + it else it }, enabled = !busy) { who = it }
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), horizontalArrangement = Arrangement.End) {
        OutlinedButton(onClick = {
            busy = true; err = null
            scope.launch {
                runCatching { call.send<WhatsAppInvite>("/api/whatsapp/invite", mapOf("person" to who)) }.onSuccess { made = who to it }.onFailure { err = it.message }
                busy = false
            }
        }, enabled = who.isNotEmpty() && !busy && !offline) { Text(tr("Make code")) }
    }
    made?.let { (person, inv) ->
        val name = others.firstOrNull { it.id == person }?.name ?: person
        val until = java.time.format.DateTimeFormatter.ofLocalizedDateTime(java.time.format.FormatStyle.SHORT).withLocale(I18n.locale).format(java.time.Instant.ofEpochMilli(inv.until.toLong()).atZone(java.time.ZoneId.systemDefault()))
        LabeledRow(tr("Code for {name}", "name" to name), sub = tr("Valid until {when}", "when" to until))
        CodeBox(inv.code)
        SetFoot(number?.let { tr("They send it from their WhatsApp to {number}.", "number" to "+$it") } ?: tr("They send it from their WhatsApp to this number."))
    }
    err?.let { NoteRow(Note(false, it)) }
}

// ---- Keys ----

/** The three levels of a key (web Secrets.tsx LEVELS): id, label, what it means. */
private val LEVELS = listOf(
    Triple("free", "Fills at once", "Taskdesk and your agents use it without asking you"), // i18n-ignore: translated where shown
    Triple("approval", "Asks you", "A chat asks you first, on your phone or computer (face or fingerprint)"), // i18n-ignore: translated where shown
    Triple("never", "Never for agents", "Only you, on your own devices"), // i18n-ignore: translated where shown
)
/** A level the key cannot move to from here (web `from` in SecretDetail): out of an approval level, or into one without a
 *  phone or computer to open it, happens on that device. */
private fun levelLocked(cur: String?, to: String, devices: Boolean): Boolean = if (cur == to) false else cur != "free" || (to != "free" && !devices)

private val KEY_NAME = Regex("^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")

/** Which part of the list a key is in (web/secretlist.ts partOf). */
internal fun secretPart(r: SecretRow): String =
    if (r.missing == true || r.check?.ok == false || r.serverCannot == true || r.conflict != null) "needs" else if (r.usedBy.isNotEmpty()) "used" else "agents"

/** The list in its order: what needs you, then in use, then agents and scripts; by name within each (web sortSecrets). */
internal fun sortSecrets(rows: List<SecretRow>): List<SecretRow> {
    val rank = mapOf("needs" to 0, "used" to 1, "agents" to 2)
    return rows.sortedWith(compareBy<SecretRow>({ rank[secretPart(it)] }, { if (it.service == "taskdesk") 0 else 1 }, { it.name }))
}

/** What a "Used by" entry says (web usedLabel, without the connector catalog's titles). */
private fun usedLabel(label: String, kind: String): String {
    val m = Regex("^(.*) (connector|model provider|agent)$").find(label)
    if (m != null && kind == "connector") return tr("{name} connector", "name" to m.groupValues[1])
    if (m != null && kind == "provider") return tr("{name} model provider", "name" to m.groupValues[1])
    if (m != null && kind == "agent") return tr("{name} agent", "name" to m.groupValues[1])
    val at = Regex("^(Voice|Messengers) › (.*)$").find(label)
    return at?.let { "${tr(it.groupValues[1])} › ${it.groupValues[2]}" } ?: label
}

private fun checkText(r: SecretRow): Pair<String, Boolean> = when {
    r.missing == true -> tr("No value yet") to true
    r.serverCannot == true -> tr("Taskdesk cannot open it at this level") to true
    r.conflict != null -> tr("Two values: pick one") to true
    r.check == null -> (if (r.checkable) tr("Not checked yet") else tr("No automatic check")) to false
    r.check.ok == false -> (r.check.detail ?: tr("Failed")) to true
    r.check.ok == null -> (r.check.detail ?: tr("No automatic check")) to false
    else -> tr("Works · {when}", "when" to ago(r.check.at.toLong())) to false
}

/**
 * Settings › Passwords and keys › Keys (web SecretsPage): New key, then the keys in three parts (Needs you, In use, Agents and scripts),
 * each opening below its row: its level, what uses it, its check, last use, the name for scripts, Replace and Delete.
 * A value goes to the server only; the phone never shows one (Show and Copy stay on the computer).
 */
@Composable
internal fun SecretsPage(call: SettingsCall, offline: Boolean, onBack: () -> Unit) {
    val S = SettingsTree.Secrets
    var page by remember { mutableStateOf<SecretsPage?>(null) }
    var note by remember { mutableStateOf<Note?>(null) }
    var q by remember { mutableStateOf("") }
    var open by remember { mutableStateOf<String?>(null) }
    var creating by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    suspend fun load() { runCatching { call.read<SecretsPage>("/api/secrets") }.onSuccess { page = it }.onFailure { note = failed(it) } }
    LaunchedEffect(Unit) { load() }
    val reload: () -> Unit = { scope.launch { load() } }
    ColumnPage(tr(SettingsTree.section("secrets").key), onBack) {
        SetFoot(tr("Keys and tokens your agents, connectors and models use."))
        NoteRow(note)
        Block("")
        SettingsRow(tr(S.NEW_KEY), enabled = !offline) { creating = true; open = null }
        if (creating) NewSecret(call, page?.devices == true, offline, onNote = { note = it }) { id -> creating = false; reload(); if (id != null) open = id }
        val p = page ?: run { if (note == null) SkeletonRows(3); return@ColumnPage }
        val failedMoves = p.move?.failed.orEmpty()
        val moveError = p.move?.error
        if (moveError != null) NoteRow(Note(false, tr("Moving your keys into the vaults did not run yet: {why}. Taskdesk tries again at its next start.", "why" to moveError)))
        else if (failedMoves.isNotEmpty()) NoteRow(Note(false, tr("{n} keys could not move into the vaults yet ({names}). Taskdesk tries again at its next start; until then they work from where they were.", "n" to failedMoves.size, "names" to failedMoves.joinToString(", ") { it.name })))
        Field(q, { q = it }, tr("Filter {n} keys", "n" to p.secrets.size))
        if (p.secrets.isEmpty() && !creating) Plain(tr("No keys yet. Agents store keys here with “taskdesk secret set”, and connectors ask for theirs."))
        val s = q.trim().lowercase()
        val rows = sortSecrets(p.secrets.filter { r -> s.isEmpty() || (listOf(r.name, r.title, r.service) + r.usedBy.map { it.label }).any { it.lowercase().contains(s) } })
        if (rows.isEmpty() && p.secrets.isNotEmpty()) Plain(tr("Nothing matches “{q}”.", "q" to q.trim()))
        listOf("needs" to S.NEEDS_YOU, "used" to S.IN_USE, "agents" to S.AGENTS).forEach { (part, title) ->
            val list = rows.filter { secretPart(it) == part }
            if (list.isEmpty()) return@forEach
            Head("${tr(title)} · ${list.size}")
            list.forEach { r ->
                val (c, bad) = checkText(r)
                val lv = LEVELS.firstOrNull { it.first == r.level }?.second
                val pal = LocalPalette.current
                Row(Modifier.fillMaxWidth().clickable { open = if (open == r.id) null else r.id; creating = false }.padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(if (r.title != r.name && r.title.isNotEmpty()) r.title else r.name, color = pal.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(listOfNotNull(if (r.usedBy.isEmpty()) tr("Agents and scripts") else r.usedBy.joinToString(", ") { usedLabel(it.label, it.kind) }, lv?.let { tr(it) }).joinToString(" · "),
                            style = MaterialTheme.typography.bodySmall, color = pal.inkFaint, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    Text(c, style = MaterialTheme.typography.bodySmall, color = if (bad) pal.danger else pal.inkFaint, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = 8.dp).fillMaxWidth(0.35f))
                }
                if (open == r.id) SecretDetail(call, r, p.devices, offline, onNote = { note = it }, reload = reload, onClose = { open = null })
            }
        }
    }
}

@Composable
private fun NewSecret(call: SettingsCall, devices: Boolean, offline: Boolean, onNote: (Note) -> Unit, onDone: (String?) -> Unit) {
    val scope = rememberCoroutineScope()
    var name by remember { mutableStateOf("") }
    var value by remember { mutableStateOf("") }
    var level by remember { mutableStateOf("free") }
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf<String?>(null) }
    Field(name, { name = it.uppercase().replace(Regex("[^A-Z0-9_]"), "_") }, tr("Environment variable name"), "EXAMPLE_API_KEY", mono = true)
    Field(value, { value = it }, tr("Value"), secret = true)
    LevelChips(level, enabled = { it == "free" || devices }) { level = it }
    if (!devices) SetFoot(tr("“Asks you” and “Never for agents” open on your phone or computer: set one up on Passwords first."))
    err?.let { NoteRow(Note(false, it)) }
    Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), horizontalArrangement = Arrangement.End) {
        TextButton(onClick = { onDone(null) }) { Text(tr("Cancel")) }
        Button(onClick = {
            val n = name.trim()
            if (!KEY_NAME.matches(n)) { err = tr("A name of letters, digits and _ (like LINEAR_API_KEY)."); return@Button }
            busy = true
            scope.launch {
                runCatching { call.send<SecretSaved>("/api/secrets/set", mapOf("name" to n, "value" to value, "level" to level)) }
                    .onSuccess { r -> onNote(Note(true, tr("{name} stored in {vault}.", "name" to n, "vault" to r.vault))); onDone("taskdesk/$n") }
                    .onFailure { err = it.message }
                value = ""; busy = false
            }
        }, enabled = name.isNotBlank() && value.isNotEmpty() && !busy && !offline) { Text(tr("Save")) }
    }
}

@Composable
private fun LevelChips(level: String?, enabled: (String) -> Boolean, onPick: (String) -> Unit) {
    Text(tr("Level"), color = LocalPalette.current.inkFaint, style = MaterialTheme.typography.labelLarge, modifier = Modifier.padding(start = 16.dp, top = 8.dp))
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        LEVELS.forEach { (id, label, _) -> FilterChip(selected = level == id, onClick = { if (level != id) onPick(id) }, enabled = enabled(id), label = { Text(tr(label)) }) }
    }
    LEVELS.firstOrNull { it.first == level }?.let { SetFoot(tr(it.third)) }
}

@Composable
private fun SecretDetail(call: SettingsCall, r: SecretRow, devices: Boolean, offline: Boolean, onNote: (Note) -> Unit, reload: () -> Unit, onClose: () -> Unit) {
    val scope = rememberCoroutineScope()
    val clip = LocalClipboardManager.current
    var replacing by remember(r.id) { mutableStateOf(r.missing == true) }
    var value by remember(r.id) { mutableStateOf("") }
    var busy by remember(r.id) { mutableStateOf<String?>(null) }
    var drop by remember(r.id) { mutableStateOf(false) }
    /** The value while it is shown (Show, after the phone's own check); gone with Hide or when the app leaves the front. */
    var shown by remember(r.id) { mutableStateOf<String?>(null) }
    val ctx = LocalContext.current
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { shown = null }
    val svc = r.service.takeIf { it != "taskdesk" }
    fun act(what: String, block: suspend () -> Unit) {
        busy = what
        scope.launch { runCatching { block() }.onFailure { onNote(failed(it)) }; busy = null }
    }
    /** Show (fingerprint, face or the screen lock right before the call) or Hide. The person's own No stays silent. */
    fun reveal() {
        if (shown != null) { shown = null; return }
        act("reveal") {
            try {
                Auth.confirm(tr("Show the value of {name}", "name" to r.name), r.vaultName ?: r.name)
            } catch (e: Cancelled) {
                return@act
            }
            shown = call.send<SecretValue>("/api/secrets/reveal", buildMap { put("name", r.name); svc?.let { put("service", it) } }).value
        }
    }
    Column(Modifier.fillMaxWidth().padding(bottom = 8.dp)) {
        SetFoot(r.vaultName?.let { tr("Key · vault {vault}", "vault" to it) } ?: tr("A connector waits for this key"))
        if (r.missing != true && r.level == "free") LabeledRow(tr("Value"), shown ?: "•".repeat(12)) { // i18n-ignore: a mask
            OutlinedButton(onClick = { reveal() }, enabled = busy == null && !offline) { Text(if (shown != null) tr("Hide") else tr("Show")) }
            shown?.let { v -> TextButton(onClick = { copySecret(ctx, r.name, v); onNote(Note(true, tr("{what} copied.", "what" to r.name))) }) { Text(tr("Copy")) } }
        } else if (r.missing != true) InfoRow(tr("Value"), tr("Opens only on your phone or computer"))
        if (r.missing != true) LevelChips(r.level ?: "free", enabled = { to -> !levelLocked(r.level, to, devices) && busy != "level" }) { l ->
            act("level") { val x = call.send<SecretSaved>("/api/secrets/level", mapOf("name" to r.name, "service" to svc, "level" to l)); onNote(Note(true, tr("{name} is in {vault} now.", "name" to r.name, "vault" to x.vault))); reload() }
        }
        if (r.level != null && r.level != "free") SetFoot(tr("Back to “Fills at once”, or to another level, on your phone or computer (Passwords there). Replacing the value here keeps its level."))
        if (r.level == "free" && !devices) SetFoot(tr("“Asks you” and “Never for agents” open on your phone or computer: set one up on Passwords first."))
        if (r.conflict != null) NoteRow(Note(false, tr("When Taskdesk moved your keys into the vaults, an older copy of this key had another value than the one kept here. Taskdesk uses the one here. Replace the value to keep the right one.")))
        if (r.serverCannot == true) NoteRow(Note(false, tr("Taskdesk itself uses this key (a model, voice or a messenger) and opens only keys that fill at once.")))
        InfoRow(tr("Used by"), if (r.usedBy.isEmpty()) tr("Agents and scripts") else r.usedBy.joinToString(", ") { usedLabel(it.label, it.kind) })
        if (r.missing != true) {
            val (c, _) = checkText(r)
            LabeledRow(tr("Check"), c) {
                if (r.checkable) OutlinedButton(onClick = {
                    act("check") {
                        val x = call.send<SecretChecked>("/api/secrets/check", mapOf("name" to r.name, "service" to svc))
                        onNote(Note(x.ok != false, when (x.ok) { true -> tr("{name} works.", "name" to r.name); false -> tr("{name} failed: {why}", "name" to r.name, "why" to (x.detail ?: "")); null -> tr("No check is known for {name}.", "name" to r.name) }))
                        reload()
                    }
                }, enabled = busy == null && !offline) { Text(tr("Check")) }
            }
            InfoRow(tr("Last use"), r.lastUse?.let { u -> listOfNotNull(ago(u.at.toLong()), u.taskTitle?.let { "“$it”" }, u.by).joinToString(" · ") } ?: tr("Not used yet"))
        }
        LabeledRow(tr("Environment variable name"), r.name, mono = true) {
            TextButton(onClick = { clip.setText(AnnotatedString("\"\$(taskdesk secret get ${r.name}${svc?.let { " --service $it" } ?: ""})\"")); onNote(Note(true, tr("{what} copied.", "what" to tr("The command")))) }) { Text(tr("Copy command")) } // i18n-ignore: a command
        }
        if (replacing) Field(value, { value = it }, if (r.missing == true) tr("Value") else tr("New value"), secret = true)
        Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            if (replacing) {
                if (r.missing != true) TextButton(onClick = { replacing = false; value = "" }) { Text(tr("Cancel")) }
                Button(onClick = {
                    act("save") {
                        call.send<SecretSaved>("/api/secrets/set", buildMap { put("name", r.name); put("value", value); svc?.let { put("service", it) } })
                        onNote(Note(true, if (r.missing == true) tr("{name} stored.", "name" to r.name) else tr("{name} replaced.", "name" to r.name)))
                        value = ""; replacing = false; reload()
                    }
                }, enabled = value.isNotEmpty() && busy == null && !offline) { Text(if (r.missing == true) tr("Add value") else tr("Save")) }
            } else {
                Button(onClick = { replacing = true }, enabled = !offline) { Text(tr("Replace")) }
            }
            Box(Modifier.weight(1f))
            if (r.missing != true) TextButton(onClick = { drop = true }, enabled = busy == null && !offline) { Text(tr("Delete")) }
        }
        // Delete asks first in a dialog (the web's confirm dialog): Cancel or the red Delete.
        if (drop) AlertDialog(
            onDismissRequest = { drop = false },
            title = { Text(tr("Delete {name}?", "name" to r.name)) },
            text = { Text(tr("Agents can no longer use it. It stays in the archive of its vault.")) },
            confirmButton = {
                TextButton(onClick = {
                    drop = false
                    act("delete") { call("/api/secrets/delete", "POST", mapOf("name" to r.name, "service" to svc)); onNote(Note(true, tr("{name} deleted (in the archive of its vault).", "name" to r.name))); onClose(); reload() }
                }) { Text(tr("Delete"), color = LocalPalette.current.danger) }
            },
            dismissButton = { TextButton(onClick = { drop = false }) { Text(tr("Cancel")) } },
        )
        if (r.missing == true) SetFoot(tr("Connectors that need it connect once it is stored"))
        Divider()
    }
}

// ---- Webhooks ----

private fun curlExample(url: String) = "curl -X POST '$url' -H 'Content-Type: application/json' -d '{\"title\":\"CI failed\",\"text\":\"Build #42 failed on main\"}'" // i18n-ignore: a command

/**
 * Settings › Webhooks (web WebhooksPane): the new URL once (Copy URL, Copy curl), the active webhooks with replies on or
 * off and Revoke, and Create webhook (name, default folder, may reply, the button that makes the secret token).
 */
@Composable
internal fun WebhooksPage(call: SettingsCall, offline: Boolean, onBack: () -> Unit) {
    val W = SettingsTree.Webhooks
    val scope = rememberCoroutineScope()
    val clip = LocalClipboardManager.current
    var items by remember { mutableStateOf<List<WebhookItem>?>(null) }
    var loadError by remember { mutableStateOf<String?>(null) }
    var privateBase by remember { mutableStateOf(false) }
    var created by remember { mutableStateOf<Pair<String, String>?>(null) }
    var adding by remember { mutableStateOf(false) }
    var name by remember { mutableStateOf("") }
    var cwd by remember { mutableStateOf("") }
    var allowReply by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var note by remember { mutableStateOf<Note?>(null) }
    var working by remember { mutableStateOf<String?>(null) }
    suspend fun load() {
        runCatching { call.read<WebhooksPage>("/api/webhooks") }
            .onSuccess { items = it.webhooks; privateBase = it.basePublic == false; loadError = null }
            .onFailure { loadError = it.message ?: tr("Failed.") }
    }
    LaunchedEffect(Unit) { load() }
    fun copy(text: String, done: String) { clip.setText(AnnotatedString(text)); note = Note(true, done) }
    fun create() {
        if (name.isBlank() || busy) return
        busy = true; error = null
        scope.launch {
            runCatching { call.send<WebhookCreated>("/api/webhooks", buildMap { put("name", name.trim()); if (cwd.isNotBlank()) put("cwd", cwd.trim()); put("allowReply", allowReply) }) }
                .onSuccess { r -> items = listOf(r.webhook) + items.orEmpty(); created = r.webhook.name to r.url; adding = false; if (r.public == false) privateBase = true; name = ""; cwd = ""; allowReply = false }
                .onFailure { error = it.message }
            busy = false
        }
    }
    ColumnPage(tr(SettingsTree.section("webhooks").key), onBack) {
        if (privateBase) NoteRow(Note(false, tr("This address is reachable only on your private network (the Taskdesk network or a tailnet), so CI, Sentry or a form on the internet cannot reach it. Put a reverse proxy with a public name in front of Taskdesk and add that name to TASKDESK_PUBLIC_HOSTS; the URLs then use it.")))
        NoteRow(note)
        created?.let { (n, url) ->
            Head(tr(W.NEW_URL))
            LabeledRow(n, url, mono = false)
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = { copy(url, tr("Webhook URL copied")) }) { Text(tr("Copy URL")) }
                OutlinedButton(onClick = { copy(curlExample(url), tr("curl example copied")) }) { Text(tr("Copy curl")) }
                TextButton(onClick = { created = null }) { Text(tr("Done")) }
            }
            SetFoot(tr("This secret URL is shown once. Copy it now — Taskdesk stores only a hash of the token."))
        }

        Head(tr(W.ACTIVE))
        val list = items
        when {
            list == null && loadError == null -> SkeletonRows(3)
            loadError != null -> LabeledRow(loadError!!) { OutlinedButton(onClick = { scope.launch { load() } }) { Text(tr("Try again")) } }
            list!!.isEmpty() -> InfoRow(tr("No incoming webhooks yet"), tr("Off"))
            else -> list.forEach { item ->
                LabeledRow(item.name, "${item.prefix}…${item.cwd?.let { " · $it" } ?: ""} · ${tr("{n} uses", "n" to item.useCount)}")
                Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = {
                        working = item.id
                        scope.launch {
                            runCatching { call.send<WebhookUpdated>("/api/webhooks/${enc(item.id)}", mapOf("allowReply" to !item.allowReply), "PATCH") }
                                .onSuccess { r -> items = items?.map { if (it.id == item.id) r.webhook else it }; note = Note(true, if (r.webhook.allowReply) tr("Replies enabled for “{name}”", "name" to item.name) else tr("Replies disabled for “{name}”", "name" to item.name)) }
                                .onFailure { note = failed(it) }
                            working = null
                        }
                    }, enabled = working != item.id && !offline) { Text(if (item.allowReply) tr("Replies: on") else tr("Replies: off")) }
                    TextButton(onClick = {
                        working = item.id
                        scope.launch {
                            runCatching { call("/api/webhooks/${enc(item.id)}", "DELETE", null) }
                                .onSuccess { items = items?.filter { it.id != item.id }; note = Note(true, tr("Webhook “{name}” revoked", "name" to item.name)) }
                                .onFailure { note = failed(it) }
                            working = null
                        }
                    }, enabled = working != item.id && !offline) { Text(if (working == item.id) tr("Revoking…") else tr("Revoke"), color = LocalPalette.current.danger) }
                }
            }
        }
        if (!adding) SettingsRow(tr(W.NEW_WEBHOOK), enabled = !offline) { adding = true }
        SetFoot(tr("Start a chat from CI, Sentry, or a form. A webhook runs with your full agent rights and is as powerful as you are: payloads from public sources (issue titles, alert text) can carry instructions. Off by default; reachable only where you expose Taskdesk (a reverse proxy with a public name)."))

        if (adding) {
            Head(tr(W.CREATE))
            SetFoot(tr("POST JSON with text (required), plus optional title, cwd, taskId, and source. Limited to 10 requests per minute per valid token and 64 KiB per payload; text is marked as untrusted input for the agent."))
            Field(name, { name = it.take(80) }, tr(W.NAME), tr("GitHub CI, Sentry alerts…"), onDone = { create() })
            SetFoot(tr("Shown on chats started by this webhook"))
            Field(cwd, { cwd = it }, tr(W.DEFAULT_FOLDER), tr("~/code/app (optional)"), mono = true, onDone = { create() })
            SetFoot(tr("Optional folder when the payload does not pass one"))
            SwitchRow(tr(W.MAY_REPLY), tr("Off by default so an external payload cannot inject messages into unrelated active chats."), allowReply, true) { allowReply = it }
            LabeledRow(tr(W.SECRET_TOKEN), error) {
                TextButton(onClick = { adding = false }) { Text(tr("Cancel")) }
                Button(onClick = { create() }, enabled = !busy && name.isNotBlank() && !offline) { Text(if (busy) tr("Creating…") else tr("Create webhook")) }
            }
        }
    }
}

// ---- GitHub ----

/** Where self-hosters read how to register their own GitHub App (the web's GITHUB_APP_DOCS). */
private const val GITHUB_APP_DOCS = "https://github.com/taskdeskdev/taskdesk/blob/master/docs/github-app.md"

/**
 * Settings › GitHub (the web's `connector-github`, web/GithubSettings.tsx): the one GitHub sign-in of the person's agents
 * (git, gh and the github connector; GitHub's device code, the code here and GitHub's page in the browser), the GitHub
 * App it goes through, Pick repositories (GitHub's install page through `openUrl`: Custom Tabs or the browser, as
 * Settings › App › Open links in says), and under Use your own GitHub App a self-hoster's own app (slug + client ID,
 * GithubAppRule first, the server checks again) or back to Taskdesk Agents. Sign out asks first.
 */
@Composable
internal fun GithubPage(call: SettingsCall, offline: Boolean, openUrl: (String) -> Unit, onBack: () -> Unit) {
    val G = SettingsTree.Github
    val p = LocalPalette.current
    val scope = rememberCoroutineScope()
    var app by remember { mutableStateOf<GithubAppState?>(null) }
    // The login (`gh auth status` through the setup checklist): null while it loads, "" when not signed in.
    var login by remember { mutableStateOf<String?>(null) }
    var slug by remember { mutableStateOf("") }
    var clientId by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var note by remember { mutableStateOf<Note?>(null) }
    var busy by remember { mutableStateOf(false) }
    var leaving by remember { mutableStateOf(false) }
    var signedOut by remember { mutableStateOf(false) }
    var confirmSignOut by remember { mutableStateOf(false) }
    var code by remember { mutableStateOf<Pair<String, GithubDevice?>?>(null) }

    suspend fun load() {
        runCatching { call.read<GithubAppState>("/api/github/app") }.onSuccess { a ->
            if (a.own) {
                if (slug.isEmpty()) slug = a.slug
                if (clientId.isEmpty()) clientId = a.clientId
            }
            app = a
        }
        runCatching { call.read<JsonObject>("/api/setup-items") }.onSuccess { page ->
            val gh = (page["items"] as? JsonArray)?.mapNotNull { it as? JsonObject }?.firstOrNull { (it["id"] as? JsonPrimitive)?.contentOrNull == "github" }
            val done = (gh?.get("state") as? JsonPrimitive)?.contentOrNull == "done"
            login = if (done) (gh?.get("detail") as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotBlank() } ?: tr("Signed in") else ""
        }
    }
    // Read again every 5 s while the page shows (the web's page does the same): a sign-in on another device shows.
    LaunchedEffect(Unit) { while (true) { load(); delay(5_000) } }

    val typedSlug = slug.trim()
    val typedId = clientId.trim()
    val unchanged = app?.let { it.own && typedSlug == it.slug && typedId == it.clientId } ?: false

    fun save(own: Boolean) {
        if (busy) return
        if (own) GithubAppRule.problem(typedSlug, typedId)?.let { error = it; return }
        error = null; busy = true
        scope.launch {
            runCatching { call.send<GithubAppState>("/api/github/app", if (own) mapOf("slug" to typedSlug, "clientId" to typedId) else mapOf("reset" to true)) }
                .onSuccess { r ->
                    app = r
                    if (!own) { slug = ""; clientId = "" }
                    signedOut = r.signedOut == true
                    if (signedOut) login = ""
                    note = Note(true, if (r.own) tr("Uses your GitHub App {slug} now", "slug" to r.slug) else tr("Uses Taskdesk Agents now"))
                }
                .onFailure { error = it.message ?: tr("Failed.") }
            busy = false
        }
    }
    fun signOut() {
        leaving = true
        scope.launch {
            runCatching { call("/api/github/logout", "POST", emptyMap()) }
                .onSuccess { login = ""; signedOut = false; note = Note(true, tr("Signed out of GitHub")); load() }
                .onFailure { note = failed(it) }
            leaving = false
        }
    }
    // GitHub by device code (the same calls as Connectors and the first start); the code shows until it ends.
    fun signIn() {
        if (code != null) return
        scope.launch {
            runCatching { (json.parseToJsonElement(call("/api/github/login", "POST", mapOf("star" to false))) as? JsonObject)?.get("terminalId")?.let { (it as? JsonPrimitive)?.contentOrNull }?.takeIf { it.isNotBlank() } ?: error(tr("The sign-in did not finish. Try again.")) }
                .onSuccess { code = it to null }
                .onFailure { note = Note(false, "GitHub: ${it.message}") } // i18n-ignore: a name
        }
    }
    LaunchedEffect(code?.first) {
        val id = code?.first ?: return@LaunchedEffect
        var misses = 0
        while (true) {
            val s = runCatching { call.read<GithubDevice>("/api/github/login/" + enc(id)) }.getOrNull()
            misses = if (s == null) misses + 1 else 0
            if (s != null && !s.done) code = id to s
            else if (s != null || misses >= 5) {
                note = if (s?.ok == true) Note(true, tr("GitHub is connected")) else Note(false, tr("The sign-in did not finish. Try again."))
                if (s?.ok == true) signedOut = false
                code = null
                load()
                return@LaunchedEffect
            }
            delay(2_000)
        }
    }

    if (confirmSignOut) AlertDialog(
        onDismissRequest = { confirmSignOut = false },
        title = { Text(tr("Sign out of GitHub?")) },
        text = { Text(tr("Your agents lose GitHub until you sign in again.")) },
        confirmButton = { TextButton(onClick = { confirmSignOut = false; signOut() }) { Text(tr("Sign out"), color = p.danger) } },
        dismissButton = { TextButton(onClick = { confirmSignOut = false }) { Text(tr("Cancel")) } },
    )

    ColumnPage(tr(SettingsTree.section("connector-github").key), onBack) {
        SetFoot(tr("One sign-in for your agents: git, gh and the github connector reach only the repositories you pick."))
        if (signedOut) {
            NoteRow(Note(false, tr("The old GitHub sign-in belonged to the other app and is gone. Sign in again.")))
            Row(Modifier.padding(horizontal = 16.dp)) { Button(onClick = { signIn() }, enabled = !offline && code == null) { Text(tr("Sign in to GitHub")) } }
        }
        code?.let { (_, s) -> GithubCodePanel(s) }
        NoteRow(note)
        Spacer8()
        val l = login
        LabeledRow(tr(G.SIGNED_IN), when { l == null -> tr("Loading…"); l.isNotEmpty() -> tr("Signed in as {login}", "login" to l); else -> null }) {
            when {
                l == null -> {}
                l.isNotEmpty() -> TextButton(onClick = { confirmSignOut = true }, enabled = !leaving && !offline) { Text(tr("Sign out")) }
                else -> Button(onClick = { signIn() }, enabled = !offline && code == null) { Text(tr("Sign in to GitHub")) }
            }
        }
        LabeledRow(tr(G.APP), app?.let { if (it.own) tr("{slug} (your own)", "slug" to it.slug) else "Taskdesk Agents" } ?: tr("Loading…")) // i18n-ignore: the app's name
        LabeledRow(tr(G.REPOSITORIES), tr("Pick the repositories agents may code in, on GitHub")) {
            OutlinedButton(onClick = { app?.installUrl?.takeIf { it.startsWith("https://") }?.let(openUrl) }, enabled = app != null) { Text(tr("Pick repositories")) }
        }
        SetFoot(tr("The app your GitHub sign-in goes through. Its token reaches only the repositories you install it on."))

        Head(tr(G.USE_OWN))
        LabeledRow(tr(G.OWN_APP)) { TextButton(onClick = { openUrl(GITHUB_APP_DOCS) }) { Text(tr("How to set one up")) } }
        SetFoot(tr("For a server you run yourself: register a GitHub App of your own with device flow on (no secret needed) and the same permissions as Taskdesk Agents. Whoever owns an app can see where it is installed, so with Taskdesk Agents the Taskdesk team can; with your own app nobody else can. Changing the app signs you out of GitHub. Bug reports as GitHub issues need Taskdesk Agents; with your own app, send them privately."))
        Field(slug, { slug = it }, tr(G.SLUG), "my-taskdesk-agents", mono = true, enabled = !busy) // i18n-ignore: an example slug
        SetFoot(tr("The last part of github.com/apps/<slug>"))
        Field(clientId, { clientId = it }, tr(G.CLIENT_ID), "Iv23li…", mono = true, enabled = !busy, onDone = { if (!unchanged) save(true) }) // i18n-ignore: an example client ID
        SetFoot(tr("On the app's settings page on GitHub: starts with Iv1. or Iv23 (not the app ID number)"))
        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(onClick = { save(true) }, enabled = !busy && !unchanged && typedSlug.isNotEmpty() && typedId.isNotEmpty() && !offline) { Text(if (busy) tr("Saving…") else tr("Use this app")) }
        }
        error?.let { NoteRow(Note(false, it)) }
        if (app?.own == true) LabeledRow(tr(G.BACK_TO_DEFAULT)) {
            OutlinedButton(onClick = { save(false) }, enabled = !busy && !offline) { Text(tr("Use Taskdesk Agents")) }
        }
    }
}

// ---- Agent browser ----

/** A site as people type it: a host name without scheme, path or "www." (web siteOf). Empty when it is no host name. */
internal fun siteOf(text: String): String {
    val h = text.trim().lowercase().replace(Regex("^[a-z]+://"), "").replace(Regex("[/?#].*$"), "").replace(Regex(":\\d+$"), "").replace(Regex("^www\\."), "")
    return if (Regex("^[a-z0-9-]+(\\.[a-z0-9-]+)+$").matches(h)) h else ""
}

/**
 * Settings › Agent browser (web AgentBrowserPage): on a server the live view (the app's own, also behind the Chats screen's globe), one row
 * that opens Network exit per site (its own page, like the web's `browser-sites`) and the sites signed out after each
 * task (only an admin changes the two lists); with a paired computer, Your Chrome there (the Taskdesk extension, and
 * retrying failed browser steps on the computer). `server` false: a single computer, only Your Chrome.
 */
@Composable
internal fun AgentBrowserPage(call: SettingsCall, admin: Boolean, offline: Boolean, openLive: (() -> Unit)?, openUrl: (String) -> Unit = {}, server: Boolean = true, computer: Boolean = false, onBack: () -> Unit) {
    val B = SettingsTree.Browser
    val scope = rememberCoroutineScope()
    var routes by remember { mutableStateOf<BrowserRoutes?>(null) }
    var homeIp by remember { mutableStateOf<HomeIpStatus?>(null) }
    var sensitive by remember { mutableStateOf<SensitiveSites?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var note by remember { mutableStateOf<Note?>(null) }
    var newSite by remember { mutableStateOf("") }
    var newExit by remember { mutableStateOf("careful") }
    var newSensitive by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf("") }
    var query by remember { mutableStateOf("") }
    var homeIpOpen by remember { mutableStateOf(false) }
    var sitesOpen by remember { mutableStateOf(false) }
    var signOutOpen by remember { mutableStateOf(false) }
    suspend fun load() {
        error = null
        runCatching { call.read<BrowserRoutes>("/api/browser/routes") }
            .onSuccess { r ->
                routes = r
                val own = r.exits.filter { it != "default" }
                newExit = if (newExit in own) newExit else if ("careful" in own) "careful" else own.firstOrNull() ?: ""
            }
            .onFailure { error = it.message }
        homeIp = runCatching { call.read<HomeIpStatus>("/api/browser/home-ip") }.getOrNull()
        sensitive = runCatching { call.read<SensitiveSites>("/api/browser/sensitive") }.getOrElse { SensitiveSites() }
    }
    LaunchedEffect(server) { if (server) load() }
    // The web's useExitName: `short` in a sentence ("3 sites through Careful").
    fun exitName(x: String, short: Boolean = false) = when (x) { "careful" -> if (short) tr("Careful") else tr("Careful: home internet address, paced like a person"); "default" -> tr("Default"); else -> x }
    fun route(site: String, exit: String, after: () -> Unit = {}) {
        busy = site
        scope.launch {
            runCatching { call.send<BrowserRoutes>("/api/browser/routes", mapOf("site" to site, "exit" to exit)) }
                .onSuccess { routes = it; note = Note(true, if (exit == "default") tr("{site} uses the default exit again", "site" to site) else tr("{site} goes out through {exit}", "site" to site, "exit" to exitName(exit, true))); after() }
                .onFailure { note = failed(it) }
            busy = ""
        }
    }
    fun saveSensitive(sites: List<String>, after: () -> Unit = {}) {
        busy = "sensitive"
        scope.launch {
            runCatching { call.send<SensitiveSites>("/api/browser/sensitive", mapOf("sites" to sites)) }.onSuccess { sensitive = it; after() }.onFailure { note = failed(it) }
            busy = ""
        }
    }
    val r = routes

    if (homeIpOpen) {
        androidx.activity.compose.BackHandler { homeIpOpen = false }
        HomeIpPage(call, admin, offline, openUrl, initial = homeIp, onChange = { homeIp = it }) { homeIpOpen = false }
        return
    }

    // Agent browser › Network exit per site (the web's `browser-sites`): All other sites, Add a site, a search once the
    // list is long, then one block per exit with its sites.
    if (sitesOpen) {
        androidx.activity.compose.BackHandler { sitesOpen = false }
        ColumnPage(tr(B.EXITS), { sitesOpen = false }) {
            SetFoot(tr("A site with a hard bot check (Cloudflare and similar) works better through the careful exit. Agents may move a site there themselves when they hit a check."))
            NoteRow(note)
            error?.let { e -> LabeledRow(e) { OutlinedButton(onClick = { scope.launch { load() } }) { Text(tr("Try again")) } } }
            Block("")
            InfoRow(tr(B.ALL_OTHER), if (r == null) tr("Loading…") else if (r.defaultExit.startsWith("direct")) tr("The server's own internet address") else tr("The server's default proxy"), loading = r == null && error == null)
            val own = r?.exits.orEmpty().filter { it != "default" }.map { it to exitName(it) }
            if (admin && r != null && own.isNotEmpty() && newExit.isNotEmpty()) {
                Text(tr(B.ADD_SITE), color = LocalPalette.current.ink, modifier = Modifier.padding(start = 16.dp, top = 8.dp))
                Field(newSite, { newSite = it }, tr("Site address"), "example.com", keyboard = KeyboardType.Uri)
                if (own.size > 1) PickRow(tr("Exit"), newExit, own) { newExit = it }
                Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), horizontalArrangement = Arrangement.End) {
                    OutlinedButton(onClick = { val s = siteOf(newSite); if (s.isEmpty()) note = Note(false, tr("Type a site such as example.com")) else route(s, newExit) { newSite = "" } }, enabled = newSite.isNotBlank() && busy.isEmpty() && !offline) { Text(tr("Add")) }
                }
            }
            val all = r?.sites?.entries?.sortedBy { it.key }.orEmpty()
            if (all.size > 12) Field(query, { query = it }, tr("Find a site"), tr("Search {n} sites", "n" to all.size))
            if (!admin) SetFoot(tr("Only an admin changes this list."))
            val q = query.trim().lowercase()
            val shown = if (q.isEmpty()) all else all.filter { q in it.key }
            val exits = all.map { it.value }.distinct().sortedWith(compareBy<String>({ it != "careful" }, { it }))
            exits.forEach { exit ->
                val sites = shown.filter { it.value == exit }
                if (sites.isNotEmpty()) {
                    Head("${exitName(exit)} · ${sites.size}") // i18n-ignore: its parts go through tr()
                    sites.forEach { (site, _) ->
                        if (admin) {
                            if (own.size > 1) PickRow(site, exit, if (own.any { it.first == exit }) own else own + (exit to exit), enabled = busy != site && !offline) { route(site, it) }
                            else Plain(site)
                            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), horizontalArrangement = Arrangement.End) {
                                TextButton(onClick = { route(site, "default") }, enabled = busy != site && !offline) { Text(tr("Remove")) }
                            }
                        } else Plain(site)
                    }
                }
            }
            if (q.isNotEmpty() && shown.isEmpty()) Plain(tr("No site matches “{q}”", "q" to query.trim()))
        }
        return
    }

    // Agent browser › Sign out after each task (its own page, like Network exit per site).
    if (signOutOpen) {
        androidx.activity.compose.BackHandler { signOutOpen = false }
        ColumnPage(tr(B.SIGN_OUT), { signOutOpen = false }) {
            NoteRow(note)
            val sen = sensitive
            when {
                sen == null -> SkeletonRows(3)
                sen.sites.isEmpty() -> Plain(tr("No sites yet"))
                else -> sen.sites.forEach { site ->
                    LabeledRow(site) { if (sen.canEditSites) TextButton(onClick = { saveSensitive(sen.sites - site) }, enabled = busy != "sensitive" && !offline) { Text(tr("Remove")) } }
                }
            }
            if (sen?.canEditSites == true) {
                Text(tr(B.ADD_SITE), color = LocalPalette.current.ink, modifier = Modifier.padding(start = 16.dp, top = 8.dp))
                Field(newSensitive, { newSensitive = it }, tr("Site address"), "dashboard.example.com", keyboard = KeyboardType.Uri)
                Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), horizontalArrangement = Arrangement.End) {
                    OutlinedButton(onClick = {
                        val s = siteOf(newSensitive)
                        when {
                            s.isEmpty() -> note = Note(false, tr("Type a site such as example.com"))
                            s in sen.sites -> newSensitive = ""
                            else -> saveSensitive(sen.sites + s) { newSensitive = "" }
                        }
                    }, enabled = newSensitive.isNotBlank() && busy != "sensitive" && !offline) { Text(tr("Add")) }
                }
            }

            SetFoot((if (sen != null && !sen.canEditSites) tr("Only an admin changes this list.") + " " else "") + tr("Production dashboards and other sensitive sites: their sign-ins are deleted when a chat's turn ends, so no agent stays signed in."))
        }
        return
    }

    ColumnPage(tr(SettingsTree.section("browser").key), onBack) {
        if (server) {
            SetFoot(tr("The Chrome on this server that agents use for websites. Sign-ins made there stay for later chats."))
            Block("")
            if (openLive != null) SettingsRow(tr(B.LIVE_VIEW), value = tr("Watch the agents, sign in to a site yourself, paste a key"), onClick = openLive)
            val hip = homeIp
            val hipSummary = when {
                hip == null -> tr("Loading…")
                !hip.set -> tr("Not set up")
                hip.always -> tr("On for every site")
                else -> tr("On for {n} sites", "n" to hip.sites.count { it.on })
            }
            SettingsRow(tr(B.HOME_IP), value = hipSummary, loading = hip == null && error == null) { homeIpOpen = true }
            // One line for the sites page's row: how many sites go out another way, by exit (the web's summary).
            val counts = r?.sites?.values?.groupingBy { it }?.eachCount().orEmpty()
            val summary = when {
                r == null -> tr("Loading…")
                counts.isEmpty() -> tr("Every site uses the default exit")
                else -> counts.entries.sortedBy { it.key }.joinToString(" · ") { tr("{n} sites through {exit}", "n" to it.value, "exit" to exitName(it.key, true)) }
            }
            SettingsRow(tr(B.EXITS), value = summary, loading = r == null && error == null) { sitesOpen = true }
            NoteRow(note)
            error?.let { e -> LabeledRow(e) { OutlinedButton(onClick = { scope.launch { load() } }) { Text(tr("Try again")) } } }

            val senCount = sensitive?.sites?.size
            SettingsRow(tr(B.SIGN_OUT), loading = senCount == null && error == null, value = when (senCount) { null -> tr("Loading…"); 0 -> tr("No sites yet"); 1 -> tr("{n} site", "n" to 1); else -> tr("{n} sites", "n" to senCount) }) { signOutOpen = true }
            SetFoot(tr("Production dashboards and other sensitive sites: their sign-ins are deleted when a chat's turn ends, so no agent stays signed in."))
        }
        // Taskdesk Chrome: a Chrome profile of its own on the person's computer (a single computer: the only part here).
        TaskdeskChromeRows(call, offline)
        // Your Chrome: the person's own Chrome on their computer (server/chromebridge.ts) and the retry there.
        if (computer) {
            if (!server) NoteRow(note)
            Head(tr(B.YOUR_CHROME))
            ChromeRow(call) { note = it }
            RetryOnComputerRow(call, offline)
        }
    }
}

/**
 * Settings › Agent browser › Home IP (the web's `HomeIpPage`, GET/POST /api/browser/home-ip): residential proxy as the
 * careful exit. Admin permissions match the server route (`canEdit` for proxy login/removal, `admin` for toggles).
 */
@Composable
internal fun HomeIpPage(
    call: SettingsCall,
    admin: Boolean,
    offline: Boolean,
    openUrl: (String) -> Unit,
    initial: HomeIpStatus? = null,
    onChange: (HomeIpStatus) -> Unit = {},
    onBack: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var status by remember { mutableStateOf(initial) }
    var error by remember { mutableStateOf<String?>(null) }
    var note by remember { mutableStateOf<Note?>(null) }
    var address by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf("") }
    suspend fun load() {
        error = null
        runCatching { call.read<HomeIpStatus>("/api/browser/home-ip") }
            .onSuccess { status = it; onChange(it) }
            .onFailure { error = it.message }
    }
    LaunchedEffect(Unit) { load() }
    fun save(body: Map<String, Any?>, key: String, done: ((HomeIpStatus) -> String)? = null, after: () -> Unit = {}) {
        busy = key
        scope.launch {
            runCatching { call.send<HomeIpStatus>("/api/browser/home-ip", body) }
                .onSuccess { r ->
                    status = r
                    onChange(r)
                    if (done != null) note = Note(true, done(r))
                    after()
                }
                .onFailure { note = failed(it) }
            busy = ""
        }
    }
    fun setUp() {
        val trimmed = address.trim()
        if (trimmed.isEmpty() || busy.isNotEmpty() || offline) return
        save(mapOf("upstream" to trimmed), "setup", done = { r -> tr("The home IP works: sites now see {ip}", "ip" to (r.ip ?: "?")) }) { address = "" }
    }

    ColumnPage(tr(SettingsTree.Browser.HOME_IP), onBack) {
        SetFoot(tr("A home internet address for the server browser. Sites that ban accounts or block servers see a home instead of a datacenter, and agents act at a person's pace there."))
        NoteRow(note)
        error?.let { e -> LabeledRow(e) { OutlinedButton(onClick = { scope.launch { load() } }) { Text(tr("Try again")) } } }
        val st = status
        when {
            st == null -> if (error == null) SkeletonRows(3)
            !st.set -> {
                Head(tr("Set up"))
                LabeledRow(tr("Recommended provider"), sub = "${st.provider.name} · ${tr(st.provider.product)}") {
                    if (st.provider.url.isNotBlank()) OutlinedButton(onClick = { openUrl(st.provider.url) }) { Text(tr("Open {name}", "name" to st.provider.name)) }
                }
                if (st.canEdit) {
                    Field(address, { address = it }, tr("Proxy address"), "http://user:password@host:port", secret = true, enabled = busy.isEmpty() && !offline, onDone = ::setUp)
                    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), horizontalArrangement = Arrangement.End) {
                        Button(onClick = ::setUp, enabled = address.isNotBlank() && busy.isEmpty() && !offline) { Text(tr("Check and save")) }
                    }
                }
                SetFoot(if (st.canEdit) tr("Buy one static residential (ISP) proxy, best in your own country, and paste its address with the login. Taskdesk checks it, then puts the recommended sites on it. The login stays on this server and never shows again.") else tr("Only an admin of this server sets up the home IP."))
            }
            else -> {
                Block("")
                LabeledRow(tr(SettingsTree.Browser.HOME_IP), sub = "${st.host.orEmpty()} · ${if (st.source == "server") tr("set up by this server's settings") else tr("set up here")}") {
                    if (st.source == "app" && st.canEdit) {
                        OutlinedButton(onClick = { save(mapOf("remove" to true), "remove", done = { tr("Home IP removed: sites use the server's own address again") }) }, enabled = busy.isEmpty() && !offline) { Text(tr("Remove")) }
                    }
                }
                SwitchRow(tr("Every site through the home IP"), tr("Off: only the sites below. On: every site, and the switches below no longer matter."), st.always, admin && busy.isEmpty() && !offline) { v ->
                    save(mapOf("always" to v), "always")
                }
                val onCount = st.sites.count { it.on }
                val sitesTitle = tr("Recommended sites")
                Head("$sitesTitle · $onCount/${st.sites.size}") // i18n-ignore
                st.sites.forEach { x ->
                    val reason = if (x.why == "locks") tr("may lock accounts signed in from a server") else tr("often blocks servers")
                    SwitchRow(x.site, "${x.who} · $reason", x.on, admin && !st.always && busy != x.site && !offline) { v ->
                        save(mapOf("site" to x.site, "on" to v), x.site)
                    }
                }
                SetFoot(if (admin) tr("A site you turn off goes out the server's own way, and Taskdesk does not warn about it again.") else tr("Only an admin changes this list."))
            }
        }
    }
}

// ---- Team ----

/** What root is at while it sets a person up (the web's STEP_LABEL). */
private val SETUP_STEPS = mapOf("account" to "Creating account…", "gateway" to "Setting up connectors…", "invite" to "Making invite link…") // i18n-ignore (English keys; tr translates)

/** One person on Settings › Team: the step root is at, the invite (Invited, time left, Copy invite link or New link) or
 *  the role on the right; a tap on another person's row opens New invite link (while invited), Make admin / Make member
 *  and Remove from server…, which asks once more inside the list (no dialog). Never your own row, never the last admin
 *  (the server refuses both too). */
@Composable
private fun PersonRow(
    p: AdminPerson, mesh: Boolean, self: Boolean, lastAdmin: Boolean, enabled: Boolean, confirming: Boolean, now: Long,
    onRole: () -> Unit, onAskRemove: () -> Unit, onCancel: () -> Unit, onRemove: () -> Unit, onCopy: (String) -> Unit, onNewInvite: () -> Unit,
) {
    val pal = LocalPalette.current
    var open by remember { mutableStateOf(false) }
    val title = p.name + (if (mesh || p.login.isEmpty()) "" else " · ${p.login}")
    val step = p.setup
    if (step != null) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 14.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(title, color = pal.ink, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
            ShimmerText(tr(SETUP_STEPS[step] ?: "Creating account…")) // i18n-ignore
        }
        return
    }
    val live = p.invite?.takeIf { it.expires > now }
    val role = if (p.invited) tr("Invited") else if (p.admin) tr("Admin") else tr("Member")
    Box {
        if (self) InfoRow(title, role)
        else SettingsRow(title, value = role, chevron = false, enabled = enabled) { open = true }
        DropdownMenu(open, { open = false }, modifier = Modifier.align(Alignment.TopEnd)) {
            if (p.invited && mesh) DropdownMenuItem(text = { Text(tr("New invite link")) }, onClick = { open = false; onNewInvite() })
            DropdownMenuItem(text = { Text(if (p.admin) tr("Make member") else tr("Make admin")) }, enabled = !lastAdmin, onClick = { open = false; onRole() })
            DropdownMenuItem(text = { Text(tr("Remove from server…"), color = pal.danger) }, enabled = !lastAdmin, onClick = { open = false; onAskRemove() })
        }
    }
    // Not joined yet, on a Taskdesk network server: the link with its time left, or a new one once it ran out.
    if (p.invited && mesh) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), horizontalArrangement = Arrangement.End, verticalAlignment = Alignment.CenterVertically) {
            if (live != null) {
                val min = maxOf(1L, kotlin.math.ceil((live.expires - now) / 60_000.0).toLong())
                Text(tr("{n} min", "n" to min.toString()), color = pal.inkMuted, style = MaterialTheme.typography.bodySmall)
                TextButton(onClick = { onCopy(live.code) }, enabled = enabled) { Text(tr("Copy invite link")) }
            } else {
                TextButton(onClick = onNewInvite, enabled = enabled) { Text(tr("New link")) }
            }
        }
    }
    if (confirming) {
        Column(Modifier.fillMaxWidth().background(pal.danger.copy(alpha = 0.10f)).padding(horizontal = 16.dp, vertical = 8.dp)) {
            Text(tr("{name} can no longer sign in; their chats and files stay on the server.", "name" to p.name), color = pal.ink, style = MaterialTheme.typography.bodyMedium)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                TextButton(onClick = onCancel, enabled = enabled) { Text(tr("Cancel")) }
                TextButton(onClick = onRemove, enabled = enabled) { Text(tr("Remove"), color = pal.danger) }
            }
        }
    }
}

/**
 * Settings › Team (admins of a shared server; web PeoplePage): the people on this server and adding one. Add person
 * (top right) opens one row at the top of the list: name, on a Tailscale server their login, Member or Admin, Add. A
 * root unit makes their account in seconds, without a restart; the new person shows at once with the step it is at,
 * then (Taskdesk network) Copy invite link with the time it is still valid.
 */
@Composable
internal fun PeoplePage(call: SettingsCall, offline: Boolean, onBack: () -> Unit) {
    val P = SettingsTree.People
    val scope = rememberCoroutineScope()
    val clip = LocalClipboardManager.current
    var data by remember { mutableStateOf<PeopleAdmin?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var note by remember { mutableStateOf<Note?>(null) }
    var adding by remember { mutableStateOf(false) }
    var name by remember { mutableStateOf("") }
    var login by remember { mutableStateOf("") }
    var admin by remember { mutableStateOf(false) }
    var sending by remember { mutableStateOf(false) }
    var confirming by remember { mutableStateOf<String?>(null) }
    var acting by remember { mutableStateOf(false) }
    var settingUp by remember { mutableStateOf(emptySet<String>()) }
    var now by remember { mutableStateOf(System.currentTimeMillis()) }
    suspend fun load() {
        runCatching { call.read<PeopleAdmin>("/api/people-admin") }.onSuccess { r ->
            // Someone root just finished: say so once.
            for (id in settingUp) {
                val p = r.people.firstOrNull { it.id == id } ?: continue
                if (p.setup == null) note = Note(true, if (p.invite != null) tr("Invite link for {name} ready", "name" to p.name) else tr("{name} added", "name" to p.name))
            }
            settingUp = r.people.filter { it.setup != null }.map { it.id }.toSet()
            data = r; error = null; now = System.currentTimeMillis()
        }.onFailure { error = it.message }
    }
    LaunchedEffect(Unit) { load() }
    val d = data
    val st = d?.status
    val busy = d?.people?.any { it.setup != null } == true
    // While root sets someone up: look every second. Otherwise the clock for the invite's time left.
    LaunchedEffect(busy) { while (busy) { delay(1000); load() } }
    LaunchedEffect(Unit) { while (true) { delay(15_000); now = System.currentTimeMillis() } }
    val installed = d != null && st?.installed != false
    val canAdd = installed && name.isNotBlank() && (d?.mesh == true || login.isNotBlank()) && !sending && !offline
    fun closeAdd() { adding = false; name = ""; login = ""; admin = false }
    fun add() {
        error = null; sending = true
        scope.launch {
            runCatching { call.send<PersonAdded>("/api/people-admin", buildMap { put("name", name); if (d?.mesh != true) put("login", login); put("admin", admin) }) }
                .onSuccess { closeAdd(); load() }
                .onFailure { error = it.message }
            sending = false
        }
    }
    // A person's role, a new invite link, and Remove from server (asked once more inside the row). The server has the same rules.
    fun setRole(p: AdminPerson, makeAdmin: Boolean) {
        error = null; acting = true
        scope.launch {
            runCatching { call.send<PersonRole>("/api/people-admin/${enc(p.id)}", mapOf("admin" to makeAdmin)) }
                .onSuccess { note = Note(true, if (it.admin) tr("{name} is an admin now", "name" to p.name) else tr("{name} is a member now", "name" to p.name)); load() }
                .onFailure { error = it.message }
            acting = false
        }
    }
    fun newInvite(p: AdminPerson) {
        error = null; acting = true
        scope.launch {
            runCatching { call.send<JsonObject>("/api/people-admin/${enc(p.id)}/invite") }
                .onSuccess { note = Note(true, tr("Invite link for {name} ready", "name" to p.name)); load() }
                .onFailure { error = it.message }
            acting = false
        }
    }
    fun remove(p: AdminPerson) {
        error = null; acting = true
        scope.launch {
            runCatching { call.send<PersonRemoved>("/api/people-admin/${enc(p.id)}", null, "DELETE") }
                .onSuccess { confirming = null; note = Note(true, tr("{name} removed", "name" to p.name)); it.note?.let { n -> error = n }; load() }
                .onFailure { error = it.message }
            acting = false
        }
    }
    ColumnPage(tr(SettingsTree.section("people").key), onBack, actions = {
        if (d != null) TextButton(onClick = { if (adding) closeAdd() else adding = true }, enabled = installed && !offline) { Text(tr("Add person")) }
    }) {
        SetFoot(tr("Everyone who can sign in to this server. Each person has their own chats, keys and connectors."))
        error?.let { NoteRow(Note(false, it)) }
        NoteRow(note)
        if (d != null && st?.installed == false) NoteRow(Note(false, tr("This server cannot add people from the app yet. An admin runs scripts/install-server.sh once, with TASKDESK_MULTIPLAYER=1.")))
        if (st?.state == "failed" && st.kind != "remove") NoteRow(Note(false, tr("{name} could not be added.", "name" to (st.name ?: "")) + (st.message?.let { "\n$it" } ?: "")))
        if (st?.state == "failed" && st.kind == "remove") NoteRow(Note(false, tr("Removing {name} did not finish.", "name" to (st.name ?: "")) + (st.message?.let { "\n$it" } ?: "")))

        Head(tr(P.ON_SERVER))
        if (adding && d != null) {
            Field(name, { name = it.take(40) }, tr("Name"), enabled = !sending, onDone = { if (canAdd) add() })
            if (!d.mesh) Field(login, { login = it }, tr("Tailscale login"), "name@example.com", enabled = !sending, keyboard = KeyboardType.Email, onDone = { if (canAdd) add() })
            PickRow(tr("Role"), if (admin) "admin" else "member", listOf("member" to tr("Member"), "admin" to tr("Admin")), enabled = !sending) { admin = it == "admin" }
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), horizontalArrangement = Arrangement.End) {
                TextButton(onClick = { closeAdd() }) { Text(tr("Cancel")) }
                Button(onClick = { add() }, enabled = canAdd) { Text(tr("Add")) }
            }
        }
        if (d == null) SkeletonRows(3)
        d?.let { dd ->
            val admins = dd.people.count { it.admin && it.setup == null }
            dd.people.forEach { p: AdminPerson ->
                PersonRow(
                    p, dd.mesh, self = p.id == dd.me, lastAdmin = p.admin && admins <= 1, enabled = !acting && !offline,
                    confirming = confirming == p.id, now = now,
                    onRole = { setRole(p, !p.admin) }, onAskRemove = { confirming = p.id }, onCancel = { confirming = null }, onRemove = { remove(p) },
                    onCopy = { code -> clip.setText(AnnotatedString(code)); note = Note(true, tr("Invite link copied")) }, onNewInvite = { newInvite(p) },
                )
            }
        }
    }
}
