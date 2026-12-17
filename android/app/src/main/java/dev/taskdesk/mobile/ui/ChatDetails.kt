package dev.taskdesk.mobile.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy
import dev.taskdesk.mobile.api.Api
import dev.taskdesk.mobile.api.TaskItem
import dev.taskdesk.mobile.tr
import kotlinx.coroutines.*
import org.json.JSONObject
import java.net.URLEncoder

private fun JSONObject.rows(name: String): List<JSONObject> {
    val array = optJSONArray(name) ?: return emptyList()
    return List(array.length()) { array.getJSONObject(it) }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ChatDetails(api: Api, task: TaskItem, own: Boolean, developer: Boolean, place: String, onClose: () -> Unit) {
    var page by remember { mutableStateOf("details") }
    var path by remember { mutableStateOf("") }
    var data by remember { mutableStateOf<JSONObject?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var retry by remember { mutableIntStateOf(0) }
    val local = task.incognito != true && (task.place == null || task.place == "mac")
    val id = task.id
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var panel by remember(id) { mutableStateOf<JSONObject?>(null) }
    var refreshing by remember(id) { mutableStateOf(false) }
    var editingJob by remember { mutableStateOf<Pair<String, String>?>(null) }
    var deletion by remember { mutableStateOf<String?>(null) }
    val links = LocalUriHandler.current
    fun load(which: String, file: String = "") {
        page = which
        path = file
        data = null
        error = null
    }
    fun back() {
        when {
            page == "details" -> onClose()
            path.isNotEmpty() -> load("files", path.substringBeforeLast('/', ""))
            else -> load("details")
        }
    }
    fun change(action: suspend () -> Unit) {
        busy = true
        error = null
        scope.launch {
            try { action() }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) { error = e.localizedMessage }
            finally { busy = false }
        }
    }
    LaunchedEffect(id, page, path, retry) {
        try {
            if (page == "details") panel = JSONObject(api.call("/api/tasks/$id/panel"))
            val url = when (page) {
                "published" -> "/api/tasks/$id/published"
                "files" -> "/api/tasks/$id/files?path=" + URLEncoder.encode(path, "UTF-8")
                "changes" -> "/api/tasks/$id/changes"
                "linear" -> "/api/tasks/$id/linear"
                else -> if (local && developer) "/api/tasks/$id/info" else return@LaunchedEffect
            }
            val result = JSONObject(api.call(url))
            ensureActive()
            data = result
        } catch (e: CancellationException) { throw e }
        catch (e: Exception) { error = e.localizedMessage }
    }
    val title = when (page) {
        "published" -> tr("Published pages")
        "files" -> path.ifEmpty { tr("Files") }
        "changes" -> tr("Changes")
        "linear" -> tr("Linear issues")
        else -> tr("Chat details")
    }
    ModalBottomSheet(onDismissRequest = onClose, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 18.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(title, Modifier.weight(1f), style = MaterialTheme.typography.titleLarge)
            TextButton(onClick = ::back) { Text(if (page == "details") tr("Done") else tr("Back")) }
        }
        LazyColumn(Modifier.fillMaxWidth().imePadding(), contentPadding = PaddingValues(18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            if (error != null) item {
                Text(error.orEmpty(), color = MaterialTheme.colorScheme.error)
                TextButton(onClick = { error = null; retry++ }) { Text(tr("Retry")) }
            }
            val info = data
            if (page == "details") {
                if (developer) item {
                    Text(tr("Environment"), style = MaterialTheme.typography.titleSmall)
                    Text(place)
                    SelectionContainer { Text(task.cwd, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall) }
                    if (local && info == null && error == null) SkeletonRows(1)
                    if (info != null && !info.isNull("branch")) Text(info.getString("branch"))
                }
                item {
                    Text(tr("Brief"), style = MaterialTheme.typography.titleSmall)
                    panel?.optString("brief")?.takeIf { it.isNotBlank() }?.let { Markdown(it) }
                    if (panel == null && error == null) SkeletonRows(1)
                    if (refreshing) SkeletonRows(1)
                    else TextButton(enabled = !busy, onClick = {
                        change {
                            api.action(id, "brief")
                            refreshing = true
                            try {
                                val before = panel?.optString("brief")
                                for (i in 1..6) {
                                    delay(2000)
                                    panel = JSONObject(api.call("/api/tasks/$id/panel"))
                                    if (panel?.optString("brief") != before) break
                                }
                            } finally { refreshing = false }
                        }
                    }) { Text(tr("Refresh brief")) }
                }
                item {
                    if (developer && own && local) {
                        OutlinedButton(onClick = { load("files") }, modifier = Modifier.fillMaxWidth()) { Text(tr("Files")) }
                        OutlinedButton(onClick = { load("changes") }, modifier = Modifier.fillMaxWidth()) { Text(tr("Changes")) }
                    }
                    OutlinedButton(onClick = { load("linear") }, modifier = Modifier.fillMaxWidth()) { Text(tr("Linear issues")) }
                }
                panel?.let { details ->
                    val contextKey = "context"
                    details.optJSONObject(contextKey)?.let { context ->
                        item {
                            Text(tr("Context used"), style = MaterialTheme.typography.titleSmall)
                            Text(context.optString("used", "—") + " / " + context.optString("capacity", "—"))
                        }
                    }
                    val outputs = details.rows("outputs")
                    if (outputs.isNotEmpty()) item { Text(tr("Outputs"), style = MaterialTheme.typography.titleSmall) }
                    items(outputs) { output ->
                        TextButton(onClick = { links.openUri(output.getString("url")) }) { Text(output.getString("label"), Modifier.fillMaxWidth()) }
                    }
                    val connectors = details.rows("connectors")
                    if (connectors.isNotEmpty()) item { Text(tr("Connectors"), style = MaterialTheme.typography.titleSmall) }
                    items(connectors) { Text(it.getString("name") + " · " + it.getString("status")) }
                    val agents = details.rows("subagents")
                    if (agents.isNotEmpty()) item { Text(tr("Subagents"), style = MaterialTheme.typography.titleSmall) }
                    items(agents) { Text(it.getString("description") + " · " + it.getString("status")) }
                }
                item { OutlinedButton(onClick = { load("published") }, modifier = Modifier.fillMaxWidth()) { Text(tr("Published pages")) } }
                val jobs = task.workflow?.jobs.orEmpty()
                if (own && jobs.isNotEmpty()) item {
                    HorizontalDivider()
                    Text(tr("Scheduled"), style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 12.dp))
                }
                if (own) items(jobs) { job ->
                    val jobId = job.id ?: return@items
                    Text(job.title ?: job.about ?: job.prompt ?: job.cron, maxLines = 3)
                    Text(dev.taskdesk.mobile.RepeatSchedule.cronWords(job.cron) { k, v -> tr(k, *v) }, style = MaterialTheme.typography.bodySmall, color = LocalPalette.current.inkMuted)
                    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        TextButton(enabled = !busy && !task.busy && task.status != "working", onClick = {
                            change { api.action(id, "run-job", mapOf("jobId" to jobId)); onClose() }
                        }) { Text(tr("Run now")) }
                        TextButton(enabled = !busy, onClick = {
                            change { api.action(id, if (job.paused == null) "pause-job" else "resume-job", mapOf("jobId" to jobId)); onClose() }
                        }) { Text(if (job.paused == null) tr("Pause") else tr("Resume")) }
                        TextButton(enabled = !busy, onClick = { editingJob = jobId to job.cron }) { Text(tr("Edit schedule")) }
                        TextButton(enabled = !busy, onClick = { deletion = jobId }) { Text(tr("Delete"), color = MaterialTheme.colorScheme.error) }
                    }
                }
                if (own && jobs.size > 1) item {
                    TextButton(enabled = !busy, onClick = { deletion = "" }) { Text(tr("End all schedules"), color = MaterialTheme.colorScheme.error) }
                }
            } else if (info == null) {
                if (error == null) item { SkeletonRows() }
            } else when (page) {
                "files" -> if (info.optString("kind") == "dir") {
                    val entries = info.rows("entries")
                    if (entries.isEmpty()) item { Text(tr("Empty folder")) }
                    items(entries) { file ->
                        val name = file.getString("name")
                        TextButton(onClick = { load("files", if (path.isEmpty()) name else "$path/$name") }) {
                            Text(name + if (file.optBoolean("dir")) "/" else "", Modifier.fillMaxWidth(), fontFamily = FontFamily.Monospace)
                        }
                    }
                    if (info.optBoolean("more")) item { Text(tr("Only part of this folder is shown.")) }
                } else item {
                    SelectionContainer { Text(if (info.isNull("text")) tr("This file is binary or too large.") else info.getString("text"), fontFamily = FontFamily.Monospace) }
                }
                "changes" -> {
                    val files = info.rows("files")
                    if (files.isEmpty()) item { Text(if (info.optBoolean("repo")) tr("No changes") else tr("Not a Git repository")) }
                    items(files) { Text(it.optString("status") + "  " + it.optString("path"), fontFamily = FontFamily.Monospace) }
                    item { SelectionContainer { Text(info.optString("diff"), fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall) } }
                    if (info.optBoolean("cut")) item { Text(tr("Only part of the diff is shown.")) }
                }
                "published" -> {
                    val pages = info.rows("pages")
                    if (pages.isEmpty()) item { Text(tr("No published pages")) }
                    items(pages) { entry ->
                        val url = entry.optString("url")
                        TextButton(enabled = url.startsWith("https://"), onClick = { links.openUri(url) }) {
                            Text(entry.optString("title", url), Modifier.fillMaxWidth())
                        }
                    }
                }
                "linear" -> {
                    val issues = info.rows("issues")
                    if (issues.isEmpty()) item { Text(if (info.has("error")) tr("Linear is unavailable.") else tr("No Linear issues")) }
                    items(issues) { issue ->
                        val url = issue.optString("url")
                        TextButton(enabled = url.startsWith("https://"), onClick = { links.openUri(url) }) {
                            Text(listOfNotNull(issue.optString("identifier"), issue.optString("title"), issue.optJSONObject("state")?.optString("name")).joinToString(" · "), Modifier.fillMaxWidth())
                        }
                    }
                }
            }
        }
    }
    editingJob?.let { (jobId, currentCron) ->
        RepeatPickerSheet(
            initial = dev.taskdesk.mobile.RepeatSchedule.fromCron(currentCron),
            edit = true,
            onSave = { picked ->
                val cron = picked.toCron()
                if (cron != null && cron != currentCron) {
                    change { api.action(id, "schedule-time", mapOf("jobId" to jobId, "cron" to cron, "tz" to java.util.TimeZone.getDefault().id)); onClose() }
                }
            },
            onDismiss = { editingJob = null },
        )
    }
    deletion?.let { key ->
        AlertDialog(onDismissRequest = { deletion = null }, title = { Text(if (key.isEmpty()) tr("End all schedules?") else tr("Delete schedule?")) },
            dismissButton = { TextButton(onClick = { deletion = null }) { Text(tr("Cancel")) } },
            confirmButton = { TextButton(onClick = {
                deletion = null
                change { api.action(id, "unschedule", if (key.isEmpty()) emptyMap() else mapOf("jobId" to key)); onClose() }
            }) { Text(tr("Delete")) } })
    }
}

// An explicit Run starts the PTY, never entering or recreating a view. No rememberSaveable for input or session keys.
@Composable
internal fun PhoneTerminal(api: Api, id: String, request: Map<String, Any?>, close: () -> Unit) {
    val scope = rememberCoroutineScope()
    var token by remember { mutableStateOf<String?>(null) }
    var input by remember { mutableStateOf("") }
    var output by remember { mutableStateOf("") }
    var ended by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var attempt by remember { mutableIntStateOf(0) }
    val secret = request["kind"] == "secret"
    fun perform(block: suspend () -> Unit) {
        if (busy) return
        busy = true
        error = null
        scope.launch {
            try { block() }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) { error = e.localizedMessage }
            finally { busy = false }
        }
    }
    fun write(data: String) {
        perform {
            api.action(id, "phone-terminal-input", mapOf("token" to token, "data" to data))
            input = ""
        }
    }
    fun finish() {
        if (token == null || ended) close()
        else perform {
            api.action(id, "phone-terminal-input", mapOf("token" to token, "stop" to true))
            close()
        }
    }
    LaunchedEffect(token, attempt) {
        val key = token ?: return@LaunchedEffect
        try {
            while (isActive && !ended) {
                val snapshot = JSONObject(api.action(id, "phone-terminal-read", mapOf("token" to key)))
                output = snapshot.getString("output")
                ended = !snapshot.isNull("exitCode")
                delay(800)
            }
        } catch (e: CancellationException) { throw e }
        catch (e: Exception) { error = e.localizedMessage }
    }
    Dialog(onDismissRequest = { if (!busy && (token == null || ended)) close() },
        properties = DialogProperties(usePlatformDefaultWidth = false, securePolicy = SecureFlagPolicy.SecureOn)) {
        Surface(Modifier.fillMaxSize()) {
            Column(Modifier.fillMaxSize().systemBarsPadding().imePadding().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(tr("Terminal"), Modifier.weight(1f), style = MaterialTheme.typography.titleLarge)
                    TextButton(onClick = ::finish, enabled = !busy) { Text(if (token != null && !ended) tr("Stop") else tr("Close")) }
                }
                val scroll = androidx.compose.foundation.rememberScrollState()
                LaunchedEffect(output) { scroll.scrollTo(scroll.maxValue) }
                SelectionContainer(Modifier.weight(1f).fillMaxWidth().verticalScroll(scroll)) {
                    Text(if (token == null) (request["command"] ?: request["block"] ?: tr("Terminal in the chat folder")).toString() else output,
                        fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall)
                }
                if (error != null) {
                    Text(error.orEmpty(), color = MaterialTheme.colorScheme.error)
                    if (token != null) Row {
                        TextButton(onClick = { error = null; attempt++ }) { Text(tr("Retry")) }
                        TextButton(onClick = close) { Text(tr("Close")) }
                    }
                }
                if (token == null) {
                    if (request["kind"] == "block") Text(tr("The agent receives the last lines of output."), style = MaterialTheme.typography.bodySmall)
                    Button(enabled = !busy, onClick = {
                        perform { token = JSONObject(api.action(id, "phone-terminal", request)).getString("token") }
                    }, modifier = Modifier.fillMaxWidth()) { Text(tr("Run")) }
                } else if (!ended) {
                    OutlinedTextField(input, { input = it }, singleLine = true, enabled = !busy, modifier = Modifier.fillMaxWidth(),
                        visualTransformation = if (secret) PasswordVisualTransformation() else VisualTransformation.None,
                        keyboardOptions = KeyboardOptions(keyboardType = if (secret) KeyboardType.Password else KeyboardType.Text, autoCorrectEnabled = false),
                        label = { Text(if (secret) tr("Secret") else tr("Input")) })
                    Row {
                        TextButton(enabled = !busy, onClick = { write("\u0003") }) { Text("Ctrl+C") } // i18n-ignore: terminal control key
                        TextButton(enabled = !busy, onClick = { write("\u0004") }) { Text("Ctrl+D") } // i18n-ignore: terminal control key
                        Spacer(Modifier.weight(1f))
                        Button(enabled = !busy, onClick = { write(input + "\r") }) { Text(tr("Send")) }
                    }
                }
            }
        }
    }
}
