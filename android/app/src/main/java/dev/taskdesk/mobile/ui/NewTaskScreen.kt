package dev.taskdesk.mobile.ui

import dev.taskdesk.mobile.tr
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExposedDropdownMenuBox
import androidx.compose.material3.ExposedDropdownMenuDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.MenuAnchorType
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.collectAsState
import androidx.compose.foundation.background
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import android.net.Uri
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import dev.taskdesk.mobile.Store
import dev.taskdesk.mobile.api.Folder
import dev.taskdesk.mobile.api.Model
import dev.taskdesk.mobile.api.Place
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import dev.taskdesk.mobile.ModelOptions
import dev.taskdesk.mobile.ModelRows
import dev.taskdesk.mobile.api.ProviderUsage
import kotlinx.serialization.json.JsonPrimitive

/**
 * New task: what to do, the folder (Automatic first, then recent ones, as on the iPhone), where it runs and the model
 * (the model picker of a task, ModelSheet, with the model's options).
 * `incognito`: this server has the incognito box, so the Incognito switch shows (ios NewTaskView).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NewTaskScreen(
    folders: List<Folder>,
    places: List<Place>,
    models: List<Model>,
    providers: List<ProviderUsage>,
    favorites: List<ModelRows.Pick>,
    onToggleFavorite: (ModelRows.Pick) -> Unit,
    sending: Boolean,
    error: String?,
    offline: Boolean,
    voiceOn: Boolean,
    shared: Store.Shared?,
    incognitoOn: Boolean = false,
    /** Developer (Settings › Optional features, PersonalPrefs.developer): off, no Folder, Runs on or Model here; the task
     *  starts with the Automatic folder, the default place and the default model (web NewSession `developer`). */
    developer: Boolean = true,
    onBack: () -> Unit,
    onDictate: (ByteArray, (String) -> Unit) -> Unit,
    onStart: (NewTask) -> Unit,
    /** A voice task that went out after a retry here: open it. */
    onOpenTask: (String) -> Unit = {},
    /** New task in a project (a project heading or page): the title names it and the task goes into it. */
    project: dev.taskdesk.mobile.Project? = null,
    /** More new tasks that did not start wait for the next New task (web NewSession's hint). */
    moreWaiting: Boolean = false,
    /** Folders and places still load: Runs on shows its place shimmering instead of nothing. */
    loading: Boolean = false,
    /** False until the model list answered: the model picker shows loading rows until then. */
    modelsLoaded: Boolean = true,
    hireApi: dev.taskdesk.mobile.api.Api? = null,
    bots: List<dev.taskdesk.mobile.api.BotStats> = emptyList(),
) {
    val p = LocalPalette.current
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val outbox by dev.taskdesk.mobile.VoiceOutbox.items.collectAsState()
    val unsentTasks = outbox.filter { it.newTask != null && !it.sent && it.failed != null }
    var prompt by rememberSaveable { mutableStateOf(shared?.text.orEmpty()) }
    var files by remember { mutableStateOf(shared?.uris.orEmpty()) }
    // "" = the default model, "auto" = Automatic, else "<provider>\u0000<model>".
    var model by rememberSaveable { mutableStateOf("") }
    // The picked model's options (reasoning, speed, …); a new model starts with its defaults.
    var traits by remember { mutableStateOf<Map<String, JsonPrimitive>>(emptyMap()) }
    var picking by rememberSaveable { mutableStateOf(false) }
    // New task's recording lives in Recordings, not here: leaving this screen never ends it (the RecordingPill shows it).
    ShowsRecordingBox(dev.taskdesk.mobile.RecordOwner.NEW_TASK)
    val rec = Recordings.of(dev.taskdesk.mobile.RecordOwner.NEW_TASK)
    // "auto": Taskdesk picks the folder from the task, or makes a new one. The default for every new task.
    var cwd by rememberSaveable { mutableStateOf(NewTask.AUTO) }
    var place by rememberSaveable { mutableStateOf<String?>(null) }
    // Developer off: what is sent, whatever was picked before the switch went off.
    val sendCwd = if (developer) cwd else NewTask.AUTO
    val sendModel = if (developer) model else ""
    val sendTraits = if (developer) traits else emptyMap()
    // Incognito: the agent runs in an empty box and knows nothing of the person. No folder, no place.
    var incognito by rememberSaveable { mutableStateOf(false) }
    val sorted = folders.sortedWith(compareBy<Folder> { if (it.recent) 0 else 1 }.thenBy { it.name.lowercase() })
    LaunchedEffect(places) { if (place == null) place = (places.firstOrNull { it.default } ?: places.firstOrNull())?.id }
    var hire by rememberSaveable { mutableStateOf(false) }
    if (hire && hireApi != null) HireBot(hireApi, bots, prompt, { hire = false }) { hire = false; onOpenTask(it) }
    Scaffold(
        modifier = Modifier.fileDrop(true) { dropped -> files = files + dropped.filterNot { it in files } },
        containerColor = p.bg,
        topBar = {
            TopAppBar(
                title = { Text(if (project != null) tr("New chat in {project}", "project" to project.name) else tr("New chat"), fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis) },
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, tr("Back")) } },
                actions = {
                    if (hireApi != null && !incognito && files.isEmpty() && project == null) {
                        androidx.compose.material3.TextButton(enabled = !offline && !sending, onClick = { hire = true }) { Text(tr("Hire a Bot")) }
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = p.bg),
            )
        },
    ) { pad ->
        Column(Modifier.padding(pad).fillMaxSize().imePadding().verticalScroll(androidx.compose.foundation.rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            // Voice tasks that did not start (VoiceOutbox.kt): the recording is kept here with Send and Delete.
            unsentTasks.forEach { o ->
                val secs = o.seconds.toInt()
                Row(Modifier.fillMaxWidth().background(p.surface, androidx.compose.foundation.shape.RoundedCornerShape(12.dp)).padding(start = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f).padding(vertical = 8.dp)) {
                        Text(tr("New chat by voice · {time}", "time" to "${secs / 60}:${"%02d".format(secs % 60)}"), color = p.ink)
                        Text(tr("Not sent: {error}", "error" to o.failed), style = MaterialTheme.typography.labelSmall, color = p.danger, maxLines = 2)
                    }
                    androidx.compose.material3.TextButton(onClick = { dev.taskdesk.mobile.VoiceOutbox.retry(ctx, o.id) { err -> if (err == null) onOpenTask(o.taskId) } }, enabled = !offline) { Text(tr("Send")) }
                    androidx.compose.material3.TextButton(onClick = { dev.taskdesk.mobile.VoiceOutbox.discard(o.id) }) { Text(tr("Delete")) }
                }
            }
            val r = rec?.recorder
            if (rec != null && r != null) {
                RecordingBar(r, rec.level, onCancel = Recordings::end,
                    onText = { wav -> Recordings.end(); onDictate(wav) { t -> if (t.isNotBlank()) prompt = if (prompt.isBlank()) t else prompt.trimEnd() + " " + t } },
                    onSend = { wav -> Recordings.end(); onStart(NewTask(prompt, sendCwd, place, sendModel, files, wav, incognito && incognitoOn && project == null, sendTraits, project?.id)) },
                    live = rec.live, started = rec.started)
            } else {
                OutlinedTextField(
                    value = prompt,
                    onValueChange = { prompt = it },
                    label = { Text(tr("What should the agent do?")) },
                    modifier = Modifier.fillMaxWidth().heightIn(min = 140.dp),
                )
                Row(verticalAlignment = Alignment.CenterVertically) {
                    AttachButton(files, { files = it }, enabled = !offline)
                    if (voiceOn) MicButton(!offline && !sending && Recordings.owner.mayStart(dev.taskdesk.mobile.RecordOwner.NEW_TASK), false) { Recordings.start(ctx, dev.taskdesk.mobile.RecordOwner.NEW_TASK) }
                }
                FileChips(files) { files = it }
            }
            // A task in a project is never incognito (the project's instructions and chats go with it).
            if (incognitoOn && project == null) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f).padding(end = 12.dp)) {
                        Text(tr("Incognito"))
                        Text(
                            if (incognito) tr("The agent runs in an empty box. It knows nothing of you, your files, memory or connectors, and nothing of the server.")
                            else tr("An agent that knows nothing of you."),
                            style = MaterialTheme.typography.bodySmall, color = p.inkFaint,
                        )
                    }
                    Switch(incognito, { incognito = it })
                }
            }
            if (developer && !(incognito && incognitoOn && project == null)) {
                Picker(tr("Folder"), listOf(NewTask.AUTO to tr("Automatic")) + sorted.map { it.path to it.name.ifBlank { it.path } }, cwd) { cwd = it }
                val projectCwd = project?.cwd?.takeIf { it.isNotBlank() }
                if (cwd == NewTask.AUTO) Text(
                    if (projectCwd != null) tr("Starts in the project's folder: {path}", "path" to projectCwd) else tr("Taskdesk picks the folder from the chat, or makes a new one."),
                    style = MaterialTheme.typography.bodySmall, color = p.inkFaint,
                )
                if (places.isNotEmpty()) Picker(tr("Runs on"), places.map { it.id to it.name }, place ?: "") { place = it }
                else if (loading) Skeleton(height = 56.dp, radius = 4.dp)
                ModelField(model, traits, models, providers) { picking = true }
            }
            if (offline) Text(tr("Offline · view only"), color = p.inkFaint, style = MaterialTheme.typography.bodySmall)
            (error ?: shared?.why)?.let { Text(it, color = p.danger, style = MaterialTheme.typography.bodySmall) }
            if (moreWaiting) Text(if (prompt.isBlank()) tr("Reopen New chat to recover the saved draft.") else tr("Send or clear this draft, then reopen New chat to recover the previous one."), color = p.inkMuted, style = MaterialTheme.typography.bodySmall)
            Button(onClick = { onStart(NewTask(prompt, sendCwd, place, sendModel, files, null, incognito && incognitoOn && project == null, sendTraits, project?.id)) }, enabled = (prompt.isNotBlank() || files.isNotEmpty()) && sendCwd.isNotBlank() && !sending && !offline, modifier = Modifier.fillMaxWidth()) {
                Text(if (sending) tr("Starting…") else tr("Start##verb"), Modifier.busy(sending))
            }
        }
    }
    if (picking) {
        val n = NewTask("", "", null, model, emptyList(), null)
        ModelSheet(ModelRows.Pick(n.provider ?: "", n.modelId ?: ""), models, providers, favorites, onToggleFavorite, onDismiss = { picking = false },
            traits = traits, onTraits = { traits = it }, loaded = modelsLoaded) { prov, m ->
            picking = false
            val next = if (prov == "auto") "auto" else prov + "\u0000" + m.orEmpty()
            if (next != model) traits = emptyMap()
            model = next
        }
    }
}

/** New task's model as a field like the others: "Default", or the provider's logo, the model and its options
 *  ("Opus 5.5 · Medium"). A tap opens the model picker (ModelSheet), the same as a task's. */
@Composable
private fun ModelField(model: String, traits: Map<String, JsonPrimitive>, models: List<Model>, providers: List<ProviderUsage>, onClick: () -> Unit) {
    val p = LocalPalette.current
    val n = NewTask("", "", null, model, emptyList(), null)
    val pick = ModelRows.Pick(n.provider ?: "", n.modelId ?: "")
    val m = models.firstOrNull { it.provider == pick.provider && it.id == pick.model }
    val provider = ProviderUsage.agentOf(pick.provider, providers)
    val detail = ModelOptions.detail(optionsOf(models, pick), traits).split(" · ").filter { it.isNotEmpty() }.joinToString(" · ") { tr(it) }
    val name = when (model) { "" -> tr("Default"); "auto" -> tr("Automatic"); else -> m?.label?.ifBlank { null } ?: pick.model }
    // The same outlined field as Folder and Runs on; a layer on top takes the tap (a read-only field keeps its own).
    Box(Modifier.fillMaxWidth()) {
        OutlinedTextField(
            value = if (detail.isEmpty()) name else "$name · $detail",
            onValueChange = {},
            readOnly = true,
            singleLine = true,
            label = { Text(tr("Model")) },
            leadingIcon = when {
                model == "auto" -> ({ Icon(Icons.Filled.Refresh, null, tint = p.ink, modifier = Modifier.size(20.dp)) })
                provider != null -> ({ ProviderLogo(ModelRows.logoKey(ModelRows.Provider(provider.id, provider.name, provider.kind, provider.ready, provider.agent)), 20) })
                else -> null
            },
            trailingIcon = { Icon(Icons.Filled.ArrowDropDown, null) },
            modifier = Modifier.fillMaxWidth(),
        )
        Box(Modifier.matchParentSize().padding(top = 8.dp).clickable(onClick = onClick)
            .semantics { contentDescription = listOf(tr("Model"), name, detail).filter { it.isNotEmpty() }.joinToString(", ") })
    }
}

/** What New task starts: `model` "" (the default), "auto", or provider + NUL + model; `traits` the model's options;
 *  `cwd` "auto" lets Taskdesk pick the folder. An incognito task has no folder, place or model of its own. */
data class NewTask(val prompt: String, val cwd: String, val place: String?, val model: String, val files: List<Uri>, val voice: ByteArray?, val incognito: Boolean = false, val traits: Map<String, JsonPrimitive> = emptyMap(), val projectId: String? = null) {
    companion object { const val AUTO = "auto" }
    val provider: String? get() = when (model) { "" -> null; "auto" -> "auto"; else -> model.substringBefore('\u0000') }
    val modelId: String? get() = when (model) { "" -> null; "auto" -> "auto"; else -> model.substringAfter('\u0000') }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun Picker(label: String, items: List<Pair<String, String>>, value: String, onPick: (String) -> Unit) {
    var open by rememberSaveable { mutableStateOf(false) }
    ExposedDropdownMenuBox(expanded = open, onExpandedChange = { open = it }) {
        OutlinedTextField(
            value = items.firstOrNull { it.first == value }?.second ?: value,
            onValueChange = {},
            readOnly = true,
            label = { Text(label) },
            trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(open) },
            modifier = Modifier.fillMaxWidth().menuAnchor(MenuAnchorType.PrimaryNotEditable),
        )
        ExposedDropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            items.forEach { (id, name) -> DropdownMenuItem(text = { Text(name) }, onClick = { onPick(id); open = false }) }
        }
    }
}
