package dev.taskdesk.mobile.ui

import android.app.DatePickerDialog
import android.app.TimePickerDialog
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.taskdesk.mobile.*
import dev.taskdesk.mobile.api.Api
import dev.taskdesk.mobile.api.json
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import java.text.DateFormat
import java.time.LocalDate
import java.util.Calendar
import java.util.Date
import java.util.TimeZone

private const val OUTBOX = "/api/inbox/outbox"
private fun stamp(ms: Long) = DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT).format(Date(ms))
private suspend inline fun <reified T> Api.readInbox(path: String): T = json.decodeFromString(call(path))

@Composable
internal fun InboxSettings(call: SettingsCall, offline: Boolean) {
    var enabled by remember { mutableStateOf(false) }
    var seconds by remember { mutableStateOf<Int?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    Column {
        FeatureSwitch(call, "inbox", offline) { enabled = it }
        LaunchedEffect(Unit) {
            runCatching { call.read<dev.taskdesk.mobile.api.FeatureSettingsView>("/api/settings/personal") }
                .onSuccess { enabled = it.features["inbox"] ?: (it.inboxUsed == true) }
        }
        if (enabled) {
            LaunchedEffect(Unit) {
                runCatching { call.read<Mailbox.Outbox>(OUTBOX) }
                    .onSuccess { seconds = it.undoSeconds }.onFailure { error = it.message }
            }
            Text(tr("Undo send"), Modifier.padding(horizontal = 16.dp))
            Chips(listOf(0, 5, 10, 20), seconds, { if (it == 0) tr("Off") else "$it s" }) { value ->
                if (!offline) scope.launch {
                    runCatching { call("$OUTBOX/settings", "POST", mapOf("undoSeconds" to value)) }
                        .onSuccess { seconds = value; error = null }.onFailure { error = it.message }
                }
            }
            error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        }
    }
}

@Composable
private fun <T> Chips(choices: List<T>, current: T?, label: (T) -> String, pick: (T) -> Unit) {
    Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        choices.forEach { v -> FilterChip(selected = current == v, onClick = { pick(v) }, label = { Text(label(v)) }) }
    }
}

@Composable
private fun WebLink(title: String, link: String?) {
    val handler = LocalUriHandler.current
    if (link != null && Uri.parse(link).scheme in listOf("https", "http")) {
        TextButton(onClick = { runCatching { handler.openUri(link) } }) { Text(title) }
    }
}

private data class EditMail(val source: String, val thread: String? = null, val body: Mailbox.MailBody = Mailbox.MailBody())
private enum class Page { LIST, CHANNELS, CALENDAR, THREAD, COMPOSE }

@Stable
private class InboxState(val api: Api, val scope: kotlinx.coroutines.CoroutineScope) {
    var page by mutableStateOf(Page.LIST)
    var view by mutableStateOf("Inbox")
    var channel by mutableStateOf("")
    var query by mutableStateOf("")
    var data by mutableStateOf<Mailbox.InboxData?>(null)
    var draft by mutableStateOf<EditMail?>(null)
    var thread by mutableStateOf<Mailbox.Thread?>(null)
    var out by mutableStateOf<List<Mailbox.OutItem>>(emptyList())
    var busy by mutableStateOf(false)
    var error by mutableStateOf<String?>(null)
    var offline by mutableStateOf(false)
    fun back() {
        error = null
        page = if (page == Page.COMPOSE && thread != null) Page.THREAD else Page.LIST
        if (page == Page.LIST) thread = null
    }
    suspend fun load() {
        data = api.readInbox("/api/inbox")
        if (data?.sources?.none { it.id == channel } == true) channel = ""
        refreshOut()
    }
    suspend fun refreshOut() {
        out = api.readInbox<Mailbox.Outbox>(OUTBOX).items.filter { it.state in listOf("waiting", "failed", "sending") }
    }
    fun run(write: Boolean = true, block: suspend () -> Unit) {
        if (busy) return
        if (write && offline) { error = tr("Offline"); return }
        busy = true
        error = null
        scope.launch {
            try { block() }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) { error = e.message }
            finally { busy = false }
        }
    }
    fun compose(edit: EditMail) {
        draft = edit
        page = Page.COMPOSE
    }
    fun open(id: String) = run(false) { readThread(id) }
    suspend fun readThread(id: String) {
        val t = api.readInbox<Mailbox.Thread>("/api/inbox/threads/$id")
        thread = t
        page = Page.THREAD
        if (t.unread == true && !offline) {
            api.call("/api/inbox/threads/$id", "POST", mapOf("unread" to false))
            thread = t.copy(unread = false)
            load()
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun InboxScreen(api: Api, channels: MutableStateFlow<Boolean>, offline: Boolean, openTask: (String) -> Unit) {
    val scope = rememberCoroutineScope()
    val box = remember(api) { InboxState(api, scope) }
    SideEffect { box.offline = offline }
    val showChannels by channels.collectAsState()
    LaunchedEffect(showChannels) {
        if (showChannels) { box.page = Page.CHANNELS; channels.value = false }
    }
    LaunchedEffect(box.page) {
        while (box.page == Page.LIST || box.data == null) {
            if (!box.busy) box.run(false) { box.load() }
            delay(30000)
        }
    }
    BackHandler(box.page != Page.LIST) { if (!box.busy) box.back() }
    Scaffold(topBar = {
        TopAppBar(
            title = { Text(when (box.page) {
                Page.CHANNELS -> tr("Channels and style")
                Page.CALENDAR -> tr("Calendar")
                Page.THREAD -> box.thread?.title.orEmpty()
                Page.COMPOSE -> if (box.draft?.thread == null) tr("New mail") else tr("Reply")
                Page.LIST -> tr("Inbox")
            }, maxLines = 1, overflow = TextOverflow.Ellipsis) },
            navigationIcon = {
                if (box.page != Page.LIST) IconButton(onClick = box::back, enabled = !box.busy) {
                    Icon(Icons.AutoMirrored.Filled.ArrowBack, tr("Back"))
                }
            },
            actions = {
                if (box.page == Page.LIST) {
                    box.data?.sources?.firstOrNull { it.channel == "email" && it.connector != null }?.let { first ->
                        IconButton({ box.compose(EditMail(first.id)) }) { Icon(Icons.Default.Add, tr("New mail")) }
                    }
                    IconButton({ box.page = Page.CALENDAR }) { Icon(Glyphs.Event, tr("Calendar")) }
                    IconButton({ box.run(false) { box.load() } }) { Icon(Icons.Default.Refresh, tr("Refresh")) }
                    IconButton({ box.page = Page.CHANNELS }) { Icon(Icons.Default.Settings, tr("Channels and style")) }
                }
            })
    }) { pad ->
        Column(Modifier.fillMaxSize().padding(pad).imePadding()) {
            if (box.busy) Skeleton(height = 4.dp)
            box.error?.let { Text(it, Modifier.padding(12.dp), color = MaterialTheme.colorScheme.error) }
            val data = box.data
            if (data == null) {
                if (!box.busy) TextButton({ box.run(false) { box.load() } }) { Text(tr("Retry")) }
            } else when (box.page) {
                Page.LIST -> InboxList(box, data)
                Page.CALENDAR -> Agenda(box)
                Page.CHANNELS -> Channels(box, data)
                Page.THREAD -> box.thread?.let { ThreadPage(box, it, openTask) }
                Page.COMPOSE -> box.draft?.let { Composer(box, it) }
            }
        }
    }
}

@Composable
private fun InboxList(box: InboxState, data: Mailbox.InboxData) {
    val query = box.query
    var result by remember { mutableStateOf<Mailbox.Search?>(null) }
    val view = box.view
    val channel = box.channel
    val now = System.currentTimeMillis()
    LaunchedEffect(query) {
        result = null
        if (query.isBlank()) return@LaunchedEffect
        delay(400)
        try { result = box.api.readInbox("/api/inbox/search?q=" + Uri.encode(query)) }
        catch (e: CancellationException) { throw e }
        catch (e: Exception) { box.error = e.message }
    }
    LaunchedEffect(box.out) {
        while (box.out.any { it.state != "failed" }) {
            delay(2000)
            if (!box.busy) runCatching { box.refreshOut() }.onFailure { box.error = it.message }
        }
    }
    val groups = when {
        query.isNotBlank() -> mapOf("matches" to "Search")
        view == "Later" -> mapOf("later" to "Later")
        view == "Archived" -> mapOf("done" to "Archived")
        view == "Scheduled" -> emptyMap()
        else -> inboxGroups
    }
    val visible = data.threads.filter { (channel.isEmpty() || it.source == channel) &&
        (if (query.isBlank()) it.group(now) in groups else result?.local?.contains(it.id) == true) }.sortedByDescending { it.last }
    OutlinedTextField(query, { box.query = it }, Modifier.fillMaxWidth().padding(horizontal = 12.dp), singleLine = true,
        placeholder = { Text(tr("Search")) }, trailingIcon = { if (query.isNotEmpty()) IconButton({ box.query = "" }) { Icon(Icons.Default.Clear, tr("Clear")) } })
    if (query.isBlank()) Chips(listOf("Inbox", "Later", "Archived", "Scheduled"), view, { tr(it) }) { box.view = it }
    if (data.sources.size > 1) Chips(listOf("") + data.sources.map { it.id }, channel,
        { id -> data.sources.find { it.id == id }?.title ?: tr("All") }) { box.channel = it }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(horizontal = 16.dp, vertical = 6.dp)) {
        items(box.out.filter { view == "Scheduled" || it.sendAt < now + 21000 && it.state != "failed" }, key = { "out-" + it.id }) { item ->
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(item.error ?: stamp(item.sendAt), style = MaterialTheme.typography.labelMedium)
                    Text(item.body.text.orEmpty(), maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                if (item.state == "waiting") TextButton({ box.run {
                    box.api.call("$OUTBOX/${item.id}/cancel", "POST")
                    box.out = box.out.filterNot { it.id == item.id }
                    box.load()
                    box.compose(EditMail(item.source, item.thread, item.body))
                } }) { Text(tr("Undo send")) }
            }
        }
        if (query.isNotBlank() && result == null && box.error == null) item { SkeletonRows() }
        if (visible.isEmpty() && query.isBlank() && (view != "Scheduled" || box.out.isEmpty())) item {
            Text(tr("Nothing here yet"), Modifier.padding(vertical = 24.dp))
            if (data.sources.isEmpty()) Button({ box.page = Page.CHANNELS }) { Text(tr("Channels and style")) }
        }
        groups.forEach { (state, label) ->
            val rows = visible.filter { query.isNotBlank() || it.group(now) == state }
            if (rows.isNotEmpty()) item { Text(tr(label), Modifier.padding(vertical = 8.dp), style = MaterialTheme.typography.titleSmall) }
            items(rows, key = { it.id }) { t ->
                Column(Modifier.fillMaxWidth().clickable { box.open(t.id) }.padding(vertical = 10.dp)) {
                    Text(t.title, fontWeight = if (t.unread == true) FontWeight.Bold else FontWeight.Medium, maxLines = 2)
                    Text(t.summary ?: t.messages.lastOrNull()?.text.orEmpty(), maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium)
                    Text(listOfNotNull(data.sources.find { it.id == t.source }?.title, stamp(t.last)).joinToString(" · "), style = MaterialTheme.typography.labelSmall)
                }
                HorizontalDivider()
            }
        }
        items(result?.errors.orEmpty()) { Text(it.error) }
        items(result?.remote.orEmpty().filter { it.known !in result?.local.orEmpty() && (channel == "" || it.source == channel) }) { hit ->
            Column(Modifier.padding(vertical = 8.dp)) {
                if (hit.known != null) TextButton({ box.open(hit.known) }) { Text(hit.subject.ifBlank { hit.from }) }
                else if (data.sources.any { it.id == hit.source && it.connector != null && it.channel in listOf("slack", "email") }) {
                    TextButton({ box.run {
                        val brief = json.decodeFromString<Mailbox.Thread>(box.api.call("/api/inbox/open", "POST", mapOf("source" to hit.source, "ext" to hit.ext)))
                        box.readThread(brief.id)
                    } }) { Text(hit.subject.ifBlank { hit.from }) }
                } else WebLink(hit.subject.ifBlank { hit.from }, hit.url)
                Text(hit.snippet)
            }
        }
    }
}

@Composable
private fun Agenda(box: InboxState) {
    var day by remember { mutableStateOf(LocalDate.now()) }
    var refresh by remember { mutableIntStateOf(0) }
    var agenda by remember { mutableStateOf<Mailbox.Agenda?>(null) }
    val context = LocalContext.current
    LaunchedEffect(day, refresh) {
        agenda = null
        box.error = null
        try {
            val tz = Uri.encode(TimeZone.getDefault().id)
            agenda = box.api.readInbox("/api/inbox/calendar?day=$day&tz=$tz&fresh=${if (refresh > 0) 1 else 0}")
        } catch (e: CancellationException) { throw e }
        catch (e: Exception) { box.error = e.message }
    }
    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                TextButton({ DatePickerDialog(context, { _, y, m, d -> day = LocalDate.of(y, m + 1, d) },
                    day.year, day.monthValue - 1, day.dayOfMonth).show() }) { Text(day.toString()) }
                TextButton({ day = LocalDate.now() }) { Text(tr("Today")) }
                IconButton({ refresh++ }) { Icon(Icons.Default.Refresh, tr("Refresh")) }
            }
        }
        if (agenda == null && box.error == null) item { SkeletonRows() }
        items(agenda?.accounts.orEmpty().filter { it.error != null }) { Text(it.account + " · " + it.error) }
        if (agenda?.events?.isEmpty() == true) item { Text(tr("No events")) }
        items(agenda?.events.orEmpty()) { event ->
            Column {
                Text(event.title, fontWeight = FontWeight.Medium)
                Text(if (event.allDay) tr("All day") else stamp(event.start) + " – " + stamp(event.end))
                Text(listOfNotNull(event.account, event.location).joinToString(" · "), style = MaterialTheme.typography.bodySmall)
                Row {
                    WebLink(tr("Join"), event.join?.url)
                    WebLink(tr("Open"), event.url)
                }
            }
        }
    }
}

private val levels = listOf("Read only", "Drafts", "Sends routine replies", "Sends replies")

@Composable
private fun Channels(box: InboxState, data: Mailbox.InboxData) {
    var offers by remember { mutableStateOf<List<Mailbox.Connector>?>(null) }
    var providers by remember { mutableStateOf<List<dev.taskdesk.mobile.api.ProviderUsage>>(emptyList()) }
    var rules by remember(data.rules) { mutableStateOf(data.rules) }
    var model by remember(data.auto.model) { mutableStateOf(data.auto.model.orEmpty()) }
    var provider by remember(data.auto.provider) { mutableStateOf(data.auto.provider.orEmpty()) }
    LaunchedEffect(data.sources.map { it.id }) {
        try {
            offers = box.api.readInbox<Mailbox.Connectors>("/api/inbox/connectors").connectors
            providers = box.api.providers()
        } catch (e: CancellationException) { throw e }
        catch (e: Exception) { box.error = e.message }
    }
    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(tr("Inbox manager"), Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                Switch(data.auto.on, { on -> box.run {
                    box.api.call("/api/inbox/auto", "POST", mapOf("on" to on))
                    box.load()
                } }, enabled = !box.busy && !box.offline)
            }
            Chips(listOf("") + providers.map { it.id }, provider,
                { id -> providers.find { it.id == id }?.name ?: tr("Your default provider") }) {
                provider = it
                model = ""
            }
            val models = providers.find { it.id == provider }?.models.orEmpty()
            if (models.isNotEmpty()) Chips(listOf("") + models, model, { it.ifBlank { tr("Default") } }) { model = it }
            else OutlinedTextField(model, { model = it }, Modifier.fillMaxWidth(), label = { Text(tr("Model")) }, singleLine = true)
            TextButton({ box.run {
                box.api.call("/api/inbox/auto", "POST", mapOf("provider" to provider, "model" to model))
                box.load()
            } }) { Text(tr("Save model")) }
            OutlinedTextField(rules, { rules = it }, Modifier.fillMaxWidth(), label = { Text(tr("Sorting rules")) }, minLines = 3)
            TextButton({ box.run {
                box.api.call("/api/inbox/rules", "POST", mapOf("rules" to rules))
                box.load()
            } }) { Text(tr("Save rules")) }
        }
        item {
            HorizontalDivider()
            TextButton({ box.run {
                box.api.call("/api/inbox/sync", "POST", long = true)
                box.load()
            } }) { Text(tr("Sync now")) }
        }
        items(data.sources, key = { it.id }) { Channel(box, it) }
        item { Text(tr("Add channel"), style = MaterialTheme.typography.titleMedium) }
        if (offers == null && box.error == null) item { SkeletonRows() }
        if (offers?.isEmpty() == true) item { Text(tr("No Gmail or Slack connector to add.")) }
        items(offers.orEmpty()) { offer ->
            OutlinedButton({ box.run {
                box.api.call("/api/inbox/sources", "POST", mapOf("connector" to offer.connector,
                    "account" to offer.account, "label" to offer.label, "channel" to offer.channel))
                box.load()
            } }) { Text(offer.label) }
        }
    }
}

@Composable
private fun Channel(box: InboxState, source: Mailbox.Source) {
    var style by remember(source.style) { mutableStateOf(source.style?.text.orEmpty()) }
    var label by remember(source.label) { mutableStateOf(source.label.orEmpty()) }
    var level by remember(source.level) { mutableIntStateOf(source.level) }
    var remove by remember { mutableStateOf(false) }
    val path = "/api/inbox/sources/${source.id}"
    Column {
        Text(source.account, fontWeight = FontWeight.Medium)
        source.sync?.at?.let { Text(stamp(it), style = MaterialTheme.typography.labelSmall) }
        source.sync?.error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        OutlinedTextField(label, { label = it }, Modifier.fillMaxWidth(), label = { Text(tr("Name")) }, singleLine = true)
        Chips(levels.indices.toList(), level, { tr(levels[it]) }) { level = it }
        if (source.styleState == "studying") SkeletonRows()
        source.styleError?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        OutlinedTextField(style, { style = it }, Modifier.fillMaxWidth(), label = { Text(tr("Writing style")) }, minLines = 3)
        Row(Modifier.horizontalScroll(rememberScrollState())) {
            TextButton({ box.run {
                val changes = mutableMapOf<String, Any?>("label" to label, "level" to level)
                if (style != source.style?.text && style.isNotBlank()) changes["style"] = style
                box.api.call(path, "POST", changes)
                box.load()
            } }) { Text(tr("Save")) }
            TextButton({ box.run { box.api.call("$path/study", "POST"); box.load() } }) { Text(tr("Study again")) }
            TextButton({ remove = true }) { Text(tr("Remove channel"), color = MaterialTheme.colorScheme.error) }
        }
        HorizontalDivider()
    }
    if (remove) AlertDialog(onDismissRequest = { remove = false }, title = { Text(source.title) },
        text = { Text(tr("Remove this channel and all its conversations from Taskdesk?")) },
        confirmButton = { TextButton({ remove = false; box.run { box.api.call(path, "DELETE"); box.load() } }) { Text(tr("Remove")) } },
        dismissButton = { TextButton({ remove = false }) { Text(tr("Cancel")) } })
}

@Composable
private fun DateAction(title: String, onPick: (Long) -> Unit) {
    val context = LocalContext.current
    TextButton(onClick = {
        val c = Calendar.getInstance().apply { add(Calendar.HOUR_OF_DAY, 1) }
        val day = DatePickerDialog(context, { _, y, m, d ->
            TimePickerDialog(context, { _, h, min ->
                c.set(y, m, d, h, min, 0)
                c.set(Calendar.MILLISECOND, 0)
                onPick(c.timeInMillis)
            }, c.get(Calendar.HOUR_OF_DAY), c.get(Calendar.MINUTE), android.text.format.DateFormat.is24HourFormat(context)).show()
        }, c.get(Calendar.YEAR), c.get(Calendar.MONTH), c.get(Calendar.DAY_OF_MONTH))
        day.datePicker.minDate = System.currentTimeMillis()
        day.show()
    }) { Text(title) }
}

@Composable
private fun ThreadPage(box: InboxState, thread: Mailbox.Thread, openTask: (String) -> Unit) {
    val source = box.data?.sources?.find { it.id == thread.source }
    val path = "/api/inbox/threads/${thread.id}"
    val gmail = source?.channel == "email" && source.connector != null
    val slack = source?.channel == "slack" && source.connector != null
    var question by remember { mutableStateOf("") }
    var messages by remember { mutableStateOf<List<Mailbox.SlackMessage>>(emptyList()) }
    var refresh by remember { mutableIntStateOf(0) }
    LaunchedEffect(slack, refresh) {
        if (slack) try {
            val result = box.api.readInbox<Mailbox.Slack>("/api/inbox/threads/${thread.id}/slack?fresh=1")
            messages = result.messages.orEmpty()
            result.error?.let { box.error = it }
        } catch (e: CancellationException) { throw e }
        catch (e: Exception) { box.error = e.message }
    }
    fun change(changes: Map<String, Any?>, close: Boolean = true) = box.run {
        box.api.call(path, "POST", changes)
        if (close) box.back() else box.readThread(thread.id)
        box.load()
    }
    fun edit(mode: String, msg: String? = null) {
        val text = if (mode == "forward") "" else thread.draft?.text.orEmpty()
        box.compose(EditMail(thread.source, thread.id, Mailbox.MailBody(text = text, mode = mode, msg = msg)))
    }
    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item {
            source?.let { Text(it.title, style = MaterialTheme.typography.labelLarge) }
            thread.summary?.let { Text(it) }
            Row(Modifier.horizontalScroll(rememberScrollState())) {
                if (thread.state != "done") TextButton({ change(mapOf("state" to "done", "snoozeUntil" to null)) }) { Text(tr("Done")) }
                if (thread.state == "done" || thread.snoozeUntil != null) TextButton({
                    change(mapOf("state" to if (thread.draft == null) "needs" else "draft", "snoozeUntil" to null))
                }) { Text(tr("Move to Inbox")) }
                TextButton({ change(mapOf("unread" to true)) }) { Text(tr("Mark unread")) }
                DateAction(tr("Later")) { at ->
                    if (at > System.currentTimeMillis()) change(mapOf("snoozeUntil" to at)) else box.error = tr("Choose a future time")
                }
                WebLink(tr("Open"), thread.url)
            }
            if (gmail) GmailActions(box, path)
        }
        items(thread.messages) { msg ->
            Column {
                Text(msg.from, fontWeight = FontWeight.Medium)
                Text(stamp(msg.at), style = MaterialTheme.typography.labelSmall)
                SelectionContainer { Text(msg.text) }
                if (slack) {
                    val reactions = messages.firstOrNull { it.id == msg.id }?.reactions.orEmpty()
                    val emoji = mapOf("white_check_mark" to "✅", "eyes" to "👀", "raised_hands" to "🙌", "+1" to "👍", "heart" to "❤️", "joy" to "😂", "tada" to "🎉", "pray" to "🙏")
                    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        (reactions.map { it.name } + emoji.keys).distinct().forEach { name ->
                            val current = reactions.find { it.name == name }
                            FilterChip(current?.mine == true, { box.run {
                                box.api.call("$path/slack", "POST", mapOf("op" to "react", "ts" to msg.id, "name" to name, "on" to (current?.mine != true)))
                                refresh++
                            } }, { Text((emoji[name] ?: name) + (current?.let { " " + it.count } ?: "")) })
                        }
                    }
                }
                if (gmail) Row(Modifier.horizontalScroll(rememberScrollState())) {
                    TextButton({ edit("reply", msg.id) }) { Text(tr("Reply")) }
                    TextButton({ edit("all", msg.id) }) { Text(tr("Reply all")) }
                    TextButton({ edit("forward", msg.id) }) { Text(tr("Forward")) }
                }
                HorizontalDivider()
            }
        }
        item {
            thread.waits?.let { Text(it) }
            thread.draft?.let { draft ->
                Text(tr("Draft"), fontWeight = FontWeight.Medium)
                Text(draft.text)
                draft.error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                TextButton({ change(mapOf("draft" to null), false) }, enabled = draft.state != "sending") { Text(tr("Discard draft")) }
            }
            Row(Modifier.horizontalScroll(rememberScrollState())) {
                Button({ edit("reply") }, enabled = thread.draft?.state != "sending") { Text(tr("Reply")) }
                TextButton({ box.run {
                    box.api.call("$path/research", "POST")
                    box.readThread(thread.id)
                } }) { Text(tr("Draft it for me")) }
                IconButton({ box.open(thread.id) }) { Icon(Icons.Default.Refresh, tr("Refresh")) }
            }
            OutlinedTextField(question, { question = it }, Modifier.fillMaxWidth(), label = { Text(tr("Ask the agent")) })
            TextButton({ box.run {
                val session = json.decodeFromString<Mailbox.Session>(box.api.call("$path/session", "POST", mapOf("text" to question)))
                question = ""
                openTask(session.task)
            } }) { Text(tr("Open chat")) }
        }
    }
}

@Composable
private fun GmailActions(box: InboxState, path: String) {
    var labels by remember { mutableStateOf<List<Mailbox.Label>>(emptyList()) }
    var active by remember { mutableStateOf<List<String>?>(null) }
    var show by remember { mutableStateOf(false) }
    var refresh by remember { mutableIntStateOf(0) }
    LaunchedEffect(path, refresh) {
        try {
            val mail = box.api.readInbox<Mailbox.Mail>("$path/mail")
            active = mail.labels
            mail.error?.let { box.error = it }
        } catch (e: CancellationException) { throw e }
        catch (e: Exception) { box.error = e.message }
    }
    val current = active ?: return
    fun action(op: String, label: String? = null) = box.run {
        val args = mutableMapOf<String, Any?>("op" to op)
        if (label != null) args[if (label in current) "remove" else "add"] = listOf(label)
        box.api.call("$path/gmail", "POST", args)
        refresh++
        box.load()
    }
    Row(Modifier.horizontalScroll(rememberScrollState())) {
        val starred = "STARRED" in current
        val trash = "TRASH" in current
        TextButton({ action(if (starred) "unstar" else "star") }) { Text(if (starred) tr("Unstar") else tr("Star")) }
        TextButton({ box.run(false) {
            val result = box.api.readInbox<Mailbox.Labels>("$path/labels")
            labels = result.labels.orEmpty()
            result.error?.let { box.error = it }
            show = !show
        } }) { Text(tr("Labels")) }
        TextButton({ action(if (trash) "untrash" else "trash") }) { Text(if (trash) tr("Restore") else tr("Move to trash")) }
    }
    if (show) labels.forEach { label ->
        Row(verticalAlignment = Alignment.CenterVertically) {
            Checkbox(label.id in current, { action("labels", label.id) })
            Text(label.name)
        }
    }
}

@Composable
private fun Composer(box: InboxState, edit: EditMail) {
    val sender = remember(edit) { InboxSend() }
    var source by remember(edit) { mutableStateOf(edit.source) }
    val sources = box.data?.sources.orEmpty()
    val from = sources.firstOrNull { it.id == source } ?: return
    val fresh = edit.thread == null
    val mail = from.channel == "email" && from.connector != null
    val forward = edit.body.mode == "forward"
    var to by remember(edit) { mutableStateOf(edit.body.to.orEmpty()) }
    var cc by remember(edit) { mutableStateOf(edit.body.cc.orEmpty()) }
    var bcc by remember(edit) { mutableStateOf(edit.body.bcc.orEmpty()) }
    var subject by remember(edit) { mutableStateOf(edit.body.subject.orEmpty()) }
    var text by remember(edit) { mutableStateOf(edit.body.text.orEmpty()) }
    var time by remember(edit) { mutableStateOf<Long?>(null) }
    val canSend = !box.busy && !box.offline && (text.isNotBlank() || forward || fresh && subject.isNotBlank()) &&
        (!fresh && !forward || to.isNotBlank()) && text.length <= 20000
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (fresh) Chips(sources.filter { it.channel == "email" && it.connector != null }.map { it.id }, source,
            { id -> sources.first { it.id == id }.title }) { source = it }
        else {
            Text(from.title, style = MaterialTheme.typography.labelMedium)
            Text(when (edit.body.mode) { "all" -> tr("Reply all"); "forward" -> tr("Forward"); else -> tr("Reply") })
            box.thread?.let { Text(it.title) }
        }
        if (mail) {
            OutlinedTextField(to, { to = it }, Modifier.fillMaxWidth(), label = { Text(tr("To")) }, singleLine = true,
                placeholder = { if (!fresh && !forward) Text(tr("Original recipients")) })
            OutlinedTextField(cc, { cc = it }, Modifier.fillMaxWidth(), label = { Text(tr("Cc")) }, singleLine = true)
            if (fresh) {
                OutlinedTextField(bcc, { bcc = it }, Modifier.fillMaxWidth(), label = { Text(tr("Bcc")) }, singleLine = true)
                OutlinedTextField(subject, { subject = it }, Modifier.fillMaxWidth(), label = { Text(tr("Subject")) }, singleLine = true)
            }
        }
        OutlinedTextField(text, { text = it }, Modifier.fillMaxWidth(), label = { Text(tr("Message")) }, minLines = 6)
        if (text.length > 20000) Text(tr("The message is too long"), color = MaterialTheme.colorScheme.error)
        time?.let { at -> TextButton({ time = null }) { Text(stamp(at) + " ×") } }
        Row(Modifier.horizontalScroll(rememberScrollState())) {
            Button(onClick = {
                val body = mutableMapOf("text" to text)
                edit.body.mode?.let { body["mode"] = it }
                edit.body.msg?.let { body["msg"] = it }
                if (mail && to.isNotBlank()) body["to"] = to
                if (mail && cc.isNotBlank()) body["cc"] = cc
                if (fresh) { body["bcc"] = bcc; body["subject"] = subject }
                val request = sender.request(source, edit.thread, body, time, TimeZone.getDefault().id)
                box.run {
                    val sent = json.decodeFromString<Mailbox.Sent>(box.api.call(OUTBOX, "POST", request, long = true)).item
                    if (sent.state == "failed") {
                        box.error = sent.error ?: tr("Send failed")
                    } else {
                        box.page = Page.LIST
                        box.thread = null
                        box.draft = null
                        box.out = listOf(sent) + box.out.filterNot { it.id == sent.id }
                        box.load()
                    }
                }
            }, enabled = canSend) { Text(if (time == null) tr("Send") else tr("Schedule##verb")) }
            DateAction(tr("Send later")) { time = it }
            if (edit.thread != null && !forward) TextButton({ box.run {
                box.api.call("/api/inbox/threads/${edit.thread}", "POST", mapOf("draft" to text))
                box.readThread(edit.thread)
            } }, enabled = text.isNotBlank() && text.length <= 20000) { Text(tr("Save draft")) }
        }
    }
}
