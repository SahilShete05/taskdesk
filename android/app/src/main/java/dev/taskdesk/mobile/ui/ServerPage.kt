package dev.taskdesk.mobile.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.material3.Button
import androidx.compose.material3.OutlinedButton
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import dev.taskdesk.mobile.api.MeshPage
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.text.style.TextOverflow
import dev.taskdesk.mobile.Pairing
import dev.taskdesk.mobile.ServerEntry
import dev.taskdesk.mobile.Servers
import dev.taskdesk.mobile.ServerInfo
import dev.taskdesk.mobile.SettingsTree
import dev.taskdesk.mobile.vault.Note
import dev.taskdesk.mobile.api.Api
import dev.taskdesk.mobile.api.Me
import dev.taskdesk.mobile.api.ServerUpdate
import dev.taskdesk.mobile.api.TrackReport
import dev.taskdesk.mobile.api.VersionInfo
import dev.taskdesk.mobile.tr
import dev.taskdesk.mobile.CareRules
import dev.taskdesk.mobile.UpdateBefore
import dev.taskdesk.mobile.UpdateFeed
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.text.DateFormat
import java.util.Date

/** What the Server row and page know of the server: its mode (server or a computer), version and updates. */
data class ServerState(val version: VersionInfo? = null, val update: ServerUpdate? = null, val track: TrackReport? = null) {
    /** A server (shared or not); a single computer's Taskdesk says `mac`. */
    val isServer: Boolean get() = version?.mode == "server" || update != null
    val behind: VersionInfo.Behind? get() = update?.version?.behind ?: version?.behind
}

/** One load for the Settings row and the page: the version (both modes), and on a server its updates. */
suspend fun loadServer(api: Api, build: Long = 0, version: String? = null): ServerState {
    val v = runCatching { api.version() }.getOrNull()
    val u = if (v?.mode == "mac") null else runCatching { api.serverUpdate() }.getOrNull()
    val t = if (build > 0) runCatching { api.track(build, version) }.getOrNull() else null
    return ServerState(v, u, t)
}

/** This app's version as every app shows it, "0.3.3 (build 195)": versionName (package.json's) and versionCode. */
fun appVersionLabel(context: android.content.Context): String? = runCatching {
    val info = context.packageManager.getPackageInfo(context.packageName, 0)
    ServerInfo.appVersion(info.versionName, appBuild(context).takeIf { it > 0 }?.toString())
}.getOrNull()

/** This app's versionName (package.json's version). */
fun appVersionName(context: android.content.Context): String? = runCatching { context.packageManager.getPackageInfo(context.packageName, 0).versionName }.getOrNull()

/** This app's versionCode, the build the server compares with its channels (server/track.ts). */
fun appBuild(context: android.content.Context): Long = runCatching {
    val info = context.packageManager.getPackageInfo(context.packageName, 0)
    if (android.os.Build.VERSION.SDK_INT >= 28) info.longVersionCode else @Suppress("DEPRECATION") info.versionCode.toLong() // i18n-ignore: annotation
}.getOrDefault(0L)

/** The saved servers for a switcher (Settings › Environments, the task list's top bar): their labels (Servers.labels), the
 *  current one and what a pick does. */
class ServerChoice(val entries: List<Entry>, val current: String?, val onSwitch: (String) -> Unit, val onAdd: () -> Unit) {
    class Entry(val id: String, val label: String, val host: String)
    val currentLabel: String? get() = entries.firstOrNull { it.id == current }?.label

    companion object {
        fun of(list: List<ServerEntry>, current: String?, onSwitch: (String) -> Unit, onAdd: () -> Unit) =
            ServerChoice(list.zip(Servers.labels(list.map { it.saved })).map { (e, l) -> Entry(e.id, l, e.host) }, current, onSwitch, onAdd)
    }
}

/** One saved server: a check on the current one, a tap switches to it, the cross removes it (after asking). */
@Composable
private fun ServerRow(e: ServerChoice.Entry, current: Boolean, onSwitch: () -> Unit, onRemove: () -> Unit) {
    val p = LocalPalette.current
    Row(
        Modifier.fillMaxWidth().clickable(enabled = !current, onClick = onSwitch).padding(start = 16.dp, end = 4.dp, top = 6.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (current) Icon(Icons.Filled.Check, tr("Current"), tint = p.ink, modifier = Modifier.size(IconSize.row)) else Spacer(Modifier.size(20.dp))
        Column(Modifier.weight(1f).padding(start = 12.dp)) {
            Text(e.label, color = p.ink, fontWeight = if (current) FontWeight.SemiBold else null, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (e.label != e.host) Text(e.host, style = MaterialTheme.typography.bodySmall, color = p.inkFaint, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        IconButton(onClick = onRemove) { Icon(Icons.Filled.Close, tr("Remove {name}", "name" to e.label), tint = p.inkFaint, modifier = Modifier.size(IconSize.row)) }
    }
}

/**
 * The server's updates for Settings › Maintenance (the iPhone's CareView), in the spec's first two blocks
 * (SettingsTree.Care): the state with Update now, then Update settings (automatic updates and the channel for an admin,
 * the versions). Also the One track warning when this app is not on the server's channel. The words come from
 * ServerInfo (web/serverinfo.ts). `load` reads the state again, `send` asks for an update or a setting.
 */
class ServerUpdates(
    private val load: suspend () -> ServerState?,
    private val send: (suspend (Map<String, Any?>) -> ServerUpdate)?,
    private val scope: kotlinx.coroutines.CoroutineScope,
    /** GET /api/server-update alone, every 2 s while an update runs (null: the state every 5 s from `load`). */
    private val poll: (suspend () -> ServerUpdate)? = null,
) {
    var state by mutableStateOf<ServerState?>(null)
    var busy by mutableStateOf(false)
    var note by mutableStateOf<Note?>(null)
    var loaded by mutableStateOf(false)
    val canAsk: Boolean get() = send != null
    /** Update now's steps (web/updateprogress.ts): the feed, and since when it runs (ms). */
    var progress by mutableStateOf<UpdateFeed?>(null)
    var startedAt by mutableStateOf(0L)
    private var askedAt = 0.0
    private var before: UpdateBefore? = null
    var following by mutableStateOf(false)
        private set
    val canFollow: Boolean get() = poll != null

    /** Update now: the steps show at once; the server's answer says where it stood, then it is read every 2 s. */
    fun updateNow() = scope.launch {
        val s = send ?: return@launch
        askedAt = System.currentTimeMillis().toDouble()
        before = null
        startedAt = System.currentTimeMillis()
        progress = UpdateFeed("server", "starting")
        busy = true
        runCatching { s(mapOf("now" to true)) }
            .onSuccess { u ->
                state = (state ?: ServerState()).copy(update = u.copy(version = u.version ?: state?.update?.version))
                before = CareRules.serverBefore(u)
                busy = false
                follow()
            }
            .onFailure { busy = false; progress = UpdateFeed("server", "failed", message = it.message ?: tr("Did not work")) }
    }

    /** An update that runs without an ask from here (another device, the timer): its steps too. */
    fun followRunning() {
        if (following || poll == null) return
        askedAt = System.currentTimeMillis().toDouble()
        before = null
        startedAt = System.currentTimeMillis()
        follow()
    }

    private fun follow() {
        val p = poll ?: return
        if (following) return
        following = true
        scope.launch {
            try {
                while (true) {
                    val f = runCatching { p() }.fold(
                        { u -> state = (state ?: ServerState()).copy(update = u.copy(version = u.version ?: state?.update?.version)); CareRules.serverFeed(u, askedAt, false, before) },
                        // The service restarts during the install: unreachable for a moment.
                        { CareRules.serverFeed(null, askedAt, progress?.phase in setOf("installing", "restarting")) },
                    )
                    val over = System.currentTimeMillis() - askedAt > 30 * 60_000
                    progress = if (over && !CareRules.ended(f)) null else f
                    if (CareRules.ended(f) || over) {
                        if (f.phase != "failed") { delay(2000); if (progress == f) progress = null }
                        reload()
                        return@launch
                    }
                    delay(2000)
                }
            } finally {
                following = false
            }
        }
    }

    suspend fun reload() { load()?.let { state = it }; loaded = true }

    fun ask(body: Map<String, Any?>, done: String) = scope.launch {
        val s = send ?: return@launch
        busy = true
        val pickedChannel = body["channel"] as? String
        runCatching { s(body) }
            .onSuccess { u ->
                val merged = u.copy(
                    version = u.version ?: state?.update?.version,
                    // The server writes the channel request to disk and updates status.json asynchronously: show the picked channel right away.
                    channel = pickedChannel ?: u.channel,
                )
                state = (state ?: ServerState()).copy(update = merged)
                note = Note(true, done)
            }
            .onFailure { note = Note(false, it.message ?: tr("Did not work")) }
        busy = false
        delay(1500)
        reload()
    }
}

/** The server's updates, loaded when the page opens and followed while an update runs. null `load`: the demo. */
@Composable
fun rememberServerUpdates(load: (suspend () -> ServerState?)?, send: (suspend (Map<String, Any?>) -> ServerUpdate)?, poll: (suspend () -> ServerUpdate)? = null): ServerUpdates? {
    val scope = rememberCoroutineScope()
    val u = remember { load?.let { ServerUpdates(it, send, scope, poll) } } ?: return null
    LaunchedEffect(Unit) { u.reload() }
    val running = u.state?.update?.let { it.pending == true || it.state == "updating" || it.state == "waiting" } == true
    // An update that runs: its steps, read every 2 s (or the state every 5 s without the poll).
    LaunchedEffect(running, u.following) {
        if (running && u.canFollow) u.followRunning() else while (running && !u.canFollow) { delay(5000); u.reload() }
    }
    return u
}

/** Update now's steps, like the web's update panel (web/UpdateProgress.tsx): the steps, a progress bar, what happens now
 *  and how long it runs. "Updated" and "Up to date" go after 2 s; a failure stays until closed. */
internal fun LazyListScope.progressBlock(up: ServerUpdates, offline: Boolean) {
    val f = up.progress ?: return
    val v = CareRules.updateView(f)
    item { Head(tr("Update progress")) }
    item {
        val p = LocalPalette.current
        val color = when (v.tone) { "failed" -> p.danger; "done" -> p.live; else -> p.info }
        var now by remember { mutableStateOf(System.currentTimeMillis()) }
        LaunchedEffect(v.tone) { while (v.tone == "busy") { delay(1000); now = System.currentTimeMillis() } }
        Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(v.title, color = p.ink, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                if (v.tone == "busy") {
                    val sec = ((now - up.startedAt) / 1000).coerceAtLeast(0)
                    Text(String.format(java.util.Locale.ROOT, "%d:%02d", sec / 60, sec % 60), color = p.inkFaint, style = MaterialTheme.typography.bodySmall) // i18n-ignore: a time
                }
            }
            Row(Modifier.padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                v.steps.forEachIndexed { i, s ->
                    if (i > 0) Text("›", color = p.inkFaint, style = MaterialTheme.typography.labelSmall) // i18n-ignore: a mark
                    Text(s.label, style = MaterialTheme.typography.labelMedium, fontWeight = if (s.state == "now") FontWeight.SemiBold else null, color = when (s.state) { "todo" -> p.inkFaint; "now" -> color; else -> p.ink })
                }
            }
            androidx.compose.material3.LinearProgressIndicator(progress = { (v.percent / 100).toFloat() },
                color = color,
                modifier = Modifier.fillMaxWidth().padding(top = 8.dp, bottom = 8.dp).semantics { contentDescription = tr("Update progress") },
            )
            Text(v.line, color = p.ink)
            v.detail?.takeIf { it.isNotEmpty() }?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = p.inkFaint) }
        }
    }
    if (v.tone == "failed") {
        item { SettingsRow(tr("Try again"), chevron = false, enabled = !offline && up.canAsk) { up.updateNow() } }
        item { SettingsRow(tr("Close"), chevron = false) { up.progress = null } }
    }
}

/** One track: this app is not on the server's channel (SERVER = DESKTOP = MOBILE), with the ways to fix it. */
internal fun LazyListScope.trackBlock(up: ServerUpdates, offline: Boolean) {
    val s = up.state ?: return
    val t = s.track?.takeIf { it.mismatch } ?: return
    item { Head(tr("One track")) }
    item { Plain(t.warning ?: tr("This app is not on the server's channel.")) }
    t.actions.forEach { a ->
        if (a.kind == "switch" && a.channel != null) item {
            SettingsRow(a.label, chevron = false, enabled = !up.busy && !offline && s.update?.admin == true) {
                up.ask(mapOf("channel" to a.channel), tr("Channel: {name}. The server and the desktop app follow it from the next check.", "name" to ServerInfo.channelName(a.channel)))
            }
        } else if (a.url != null) item {
            val uri = androidx.compose.ui.platform.LocalUriHandler.current
            SettingsRow(a.label) { runCatching { uri.openUri(a.url) } }
        }
    }
    item { SetFoot(if (s.update?.admin == true) tr("Server, desktop app and phone app belong on the same channel.") else tr("Server, desktop app and phone app belong on the same channel. Only an admin can switch the server and the desktop app.")) }
}

/** Updates, the first block of Maintenance: the state, why it waits, the last check and Update now. `fallback`: the
 *  care status's line while the server's own state is not there (a single computer answers no /api/server-update). */
internal fun LazyListScope.updatesBlock(up: ServerUpdates, offline: Boolean, fallback: String?) {
    val s = up.state
    val u = s?.update
    val v = u?.version ?: s?.version
    item { Spacer8() }
    if (s == null) {
        item { if (fallback != null) InfoRow(tr(SettingsTree.Care.UPDATES), fallback) else if (!up.loaded) SkeletonRows(2, trailing = SkeletonTrailing.VALUE) }
        return
    }
    item { InfoRow(tr(SettingsTree.Care.UPDATES), u?.let { ServerInfo.updateLabel(it)?.text } ?: ServerInfo.behindLabel(v?.behind?.commits) ?: fallback ?: tr("Up to date")) }
    if (u == null) return
    // Says that nobody has to update by hand (web: the Updates row of Settings › Maintenance).
    if (u.installed && u.auto != false && u.state != "failed") item { Plain(tr("Updates itself")) }
    if (u.state == "waiting") item { InfoRow(tr("Why it waits"), waitLine(u)) }
    if (u.state == "failed" && !u.message.isNullOrEmpty()) item { Plain(u.message) }
    u.checkedAt?.let { at -> item { InfoRow(tr("Last check"), DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(at.toLong()))) } }
    if (u.installed && up.canAsk) item {
        SettingsRow(
            if (u.state == "waiting") tr("Update now, chats resume") else tr("Update now"),
            value = if (up.busy) "…" else null, chevron = false,
            enabled = !up.busy && !offline && u.pending != true && u.state != "updating" && (up.progress?.let { CareRules.ended(it) } ?: true),
        ) { if (up.canFollow) up.updateNow() else up.ask(mapOf("now" to true), tr("Update started. Working chats resume after the restart.")) }
    }
    if (!u.installed) item { SetFoot(tr("Automatic updates are not set up on this server yet. Once as root on the server: sudo /opt/taskdesk-deploy/scripts/update-server.sh. After that every update goes through Taskdesk.")) }
}

/** Update settings: automatic updates and the channel (an admin changes them), the versions of the server and this app. */
internal fun LazyListScope.updateSettingsBlock(up: ServerUpdates, offline: Boolean) {
    val s = up.state ?: return
    val u = s.update
    val v = u?.version ?: s.version
    val canSwitch = ServerInfo.canSwitchChannel(u)
    if (v?.commit == null && u?.installed != true) return
    item { Head(tr(SettingsTree.Care.UPDATE_SETTINGS)) }
    if (u != null && u.admin == true && u.installed && up.canAsk) {
        item {
            SwitchRow(tr("Update automatically"), null, u.auto != false, !up.busy && !offline) { on ->
                up.ask(mapOf("auto" to on), if (on) tr("Automatic updates on") else tr("Automatic updates paused (Update now still works)"))
            }
        }
        item {
            val p = LocalPalette.current
            var channelOpen by remember { mutableStateOf(false) }
            val currentChannel = ServerInfo.channelId(u.channel)
            Box {
                SettingsRow(tr("Channel"), value = ServerInfo.channelName(u.channel), enabled = !up.busy && !offline) { channelOpen = true }
                DropdownMenu(channelOpen, onDismissRequest = { channelOpen = false }, modifier = Modifier.align(Alignment.TopEnd)) {
                    ServerInfo.channels.forEach { (id, label, tip) ->
                        DropdownMenuItem(
                            text = {
                                Column {
                                    Text(label, fontWeight = if (id == currentChannel) FontWeight.SemiBold else null)
                                    Text(tip, style = MaterialTheme.typography.bodySmall, color = p.inkFaint)
                                }
                            },
                            onClick = {
                                channelOpen = false
                                if (id != currentChannel) up.ask(mapOf("channel" to id), tr("Channel: {name}. The server follows it from the next check.", "name" to label))
                            },
                        )
                    }
                }
            }
        }
    } else if (u?.installed == true) {
        item { InfoRow(tr("Automatic updates"), (if (u.auto == false) tr("Paused") else tr("Automatic")) + " · " + ServerInfo.channelName(u.channel)) }
    }
    if (v?.commit != null) {
        item { InfoRow(tr("Running"), (ServerInfo.serverVersion(v.version, v.commit) ?: v.commit.take(7)) + (v.at?.let { " · " + DateFormat.getDateInstance(DateFormat.MEDIUM).format(Date(it.toLong())) } ?: "")) }
        item { appVersionLabel(androidx.compose.ui.platform.LocalContext.current)?.let { a -> InfoRow(tr("This app"), a) } }
        // When the person can switch the channel above, no second display-only Channel row (#1325).
        if (!canSwitch && u?.installed != true) item { InfoRow(tr("Channel"), ServerInfo.channelName(u?.channel ?: v.channel)) }
        item { InfoRow(tr("Newest"), ServerInfo.behindLabel(v.behind?.commits) ?: tr("Up to date")) }
    }
    if (u != null && u.installed) item {
        SetFoot(
            if (u.admin == true) tr("Checks every 5 minutes and installs a new version by itself. While chats work, a restart waits: at most one every 45 minutes") + ". " +
                (ServerInfo.channels.firstOrNull { it.first == ServerInfo.channelId(u.channel) }?.third ?: "")
            else u.admins?.takeIf { it.isNotEmpty() }?.let { tr("{names} can change the channel and automatic updates.", "names" to it.joinToString(", ")) } ?: tr("An admin of the server can change the channel and automatic updates."),
        )
    }
}

/**
 * The network blocks at the end of Settings › Environments (DevicesScreen; the web's NetworkPage in web/Network.tsx, the
 * iPhone's NetworkSections), in the groups of web/settings.cases.json (SettingsTree.Places): the Taskdesk network (a
 * one-time code for another phone, a QR code, or a computer, text to paste into the desktop app; only the person makes a
 * code; the code shows right below), the Connection (the server this phone is connected to: address, the saved servers
 * to switch, add or remove (web/servers.ts), how it is reached, Disconnect: the current one is removed, the next saved
 * one takes over) and Shared links under Advanced, folded like the web's. In the demo only Leave the demo.
 * The state lives here (`rememberNetworkBlocks`), so a code survives scrolling; `networkBlocks` puts the items into the
 * page's list and `NetworkDialogs` shows its questions.
 */
class NetworkBlocks internal constructor(private val api: Api, private val scope: kotlinx.coroutines.CoroutineScope) {
    /** The server's own word (GET /api/version): a shared server, not a single computer; null: not known yet. */
    var isServerNow by mutableStateOf<Boolean?>(null)
    var disconnecting by mutableStateOf(false)
    var removing by mutableStateOf<ServerChoice.Entry?>(null)
    var mesh by mutableStateOf<MeshPage?>(null)
    internal var join by mutableStateOf<MeshJoinCode?>(null)
    var error by mutableStateOf<String?>(null)
    var busy by mutableStateOf(false)
    var copied by mutableStateOf(false)
    /** Advanced (Shared links): folded, like the web's. */
    var advanced by mutableStateOf(false)

    suspend fun loadMesh() { runCatching { api.mesh() }.onSuccess { mesh = it; error = null }.onFailure { error = it.message } }

    fun add(kind: String) = scope.launch {
        busy = true
        runCatching { api.meshJoin(kind) }
            .onSuccess { join = MeshJoinCode(kind, it.code, runCatching { java.time.Instant.parse(it.expires) }.getOrNull()); copied = false; error = null }
            .onFailure { error = it.message }
        busy = false
    }
}

/** The network blocks' state for this pairing: loads the server's kind and the Taskdesk network, and while a code is
 *  shown reads the network again (a new device shows up on Environments once it joined; the code stays until Done). */
@Composable
fun rememberNetworkBlocks(api: Api, pairing: Pairing): NetworkBlocks {
    val scope = rememberCoroutineScope()
    val b = remember(pairing.host, pairing.port) { NetworkBlocks(api, scope) }
    LaunchedEffect(b) {
        if (pairing.isDemo) return@LaunchedEffect
        launch { b.isServerNow = runCatching { api.version() }.getOrNull()?.let { it.mode != "mac" } }
        launch { b.loadMesh() }
    }
    LaunchedEffect(b.join) { while (b.join != null) { delay(4000); b.loadMesh() } }
    return b
}

/** The invite from the Add menu, shown above the map while it is active. */
internal fun LazyListScope.networkInvite(b: NetworkBlocks) {
    // The code (or an error) right below the buttons, where the tap was.
    b.error?.let { e -> item { Text(e, color = LocalPalette.current.danger, modifier = Modifier.padding(16.dp)) } }
    b.join?.let { j ->
        val forPhone = j.kind == "phone"
        item { Head(if (forPhone) tr("Scan it with the other phone's Taskdesk app") else tr("Paste it into the desktop app on the computer")) }
        item {
            val clipboard = androidx.compose.ui.platform.LocalClipboardManager.current
            val ctx = androidx.compose.ui.platform.LocalContext.current
            Panel {
                if (forPhone) {
                    val qr = remember(j.code) { qrBitmap(j.code) }
                    Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                        Image(qr.asImageBitmap(), tr("Invite link for the Taskdesk network"), Modifier.size(240.dp), filterQuality = FilterQuality.None)
                    }
                } else {
                    Text(j.code, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall, maxLines = 4)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(onClick = { clipboard.setText(AnnotatedString(j.code)); b.copied = true }, modifier = Modifier.weight(1f)) { Text(if (b.copied) tr("Copied") else tr("Copy the code")) }
                        OutlinedButton(onClick = {
                            val send = android.content.Intent(android.content.Intent.ACTION_SEND).setType("text/plain").putExtra(android.content.Intent.EXTRA_TEXT, j.code)
                            ctx.startActivity(android.content.Intent.createChooser(send, tr("Send it to the computer")))
                        }) { Text(tr("Send")) }
                    }
                }
                TextButton(onClick = { b.join = null; b.copied = false }) { Text(tr("Done")) }
            }
        }
        item {
            val until = j.expires?.let { java.time.format.DateTimeFormatter.ofPattern("HH:mm").withZone(java.time.ZoneId.systemDefault()).format(it) }
            Foot((if (until != null) tr("Valid once, until {time}. Keep it private: whoever uses it acts as you.", "time" to until) else tr("Valid once. Keep it private: whoever uses it acts as you.")) + if (j.kind == "phone") "" else " " + tr("On the computer: the desktop app's start page, or its menu File › Server › Add Server…"))
        }
    }

}

internal fun LazyListScope.networkAdvanced(b: NetworkBlocks, api: Api, pairing: Pairing, onDisconnect: () -> Unit) {
    if (pairing.isDemo) {
        item { SettingsRow(tr("Leave the demo"), danger = true, chevron = false, onClick = onDisconnect) }
        return
    }

    // Advanced: Shared links, folded like the web's (CarePage's fold).
    item {
        Row(Modifier.fillMaxWidth().clickable { b.advanced = !b.advanced }.padding(start = 16.dp, top = 24.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(tr("Advanced"), style = MaterialTheme.typography.labelLarge, color = LocalPalette.current.inkFaint)
            Disclosure(b.advanced, Modifier.padding(start = 6.dp))
        }
    }
    if (b.advanced) sharedLinksBlock(api)
}

/** The network blocks' questions: remove a saved server, disconnect from the current one. */
@Composable
internal fun NetworkDialogs(b: NetworkBlocks, me: Me?, onDisconnect: () -> Unit, servers: ServerChoice?, onRemove: (String) -> Unit) {
    val p = LocalPalette.current
    val isServer = b.isServerNow ?: (me?.multiplayer == true)
    b.removing?.let { e ->
        val last = (servers?.entries?.size ?: 1) <= 1
        AlertDialog(
            onDismissRequest = { b.removing = null },
            title = { Text(tr("Remove {name}?", "name" to e.label)) },
            text = {
                Text(
                    if (last) tr("Your chats stay on the server. This phone forgets it and shows the connect screen; connect again any time.")
                    else if (e.id == servers?.current) tr("Your chats stay on the server. This phone forgets it and switches to the next server in the list.")
                    else tr("Your chats stay on the server. This phone forgets it; connect again any time."),
                )
            },
            confirmButton = { TextButton(onClick = { b.removing = null; if (last) onDisconnect() else onRemove(e.id) }) { Text(tr("Remove"), color = p.danger) } },
            dismissButton = { TextButton(onClick = { b.removing = null }) { Text(tr("Cancel")) } },
        )
    }

    if (b.disconnecting) AlertDialog(
        onDismissRequest = { b.disconnecting = false },
        title = { Text(if (isServer) tr("Disconnect from the server?") else tr("Disconnect from Taskdesk?")) },
        text = { Text(if (isServer) tr("Your chats stay on the server. Connect this phone again, or to another server, any time.") else tr("Your chats stay in Taskdesk. Connect this phone again, or to another server, any time.")) },
        confirmButton = { TextButton(onClick = { b.disconnecting = false; onDisconnect() }) { Text(tr("Disconnect"), color = p.danger) } },
        dismissButton = { TextButton(onClick = { b.disconnecting = false }) { Text(tr("Cancel")) } },
    )
}

/** A one-time code of the Taskdesk network on screen: for a phone (a QR code) or a computer (text), until when. */
internal data class MeshJoinCode(val kind: String, val code: String, val expires: java.time.Instant?)

private fun waitLine(u: ServerUpdate): String {
    var s = u.working?.let { if (it == 1) tr("1 chat works") else tr("{n} chats work", "n" to it) } ?: tr("Waits for no chat working")
    u.waitUntil?.let { s += ", " + tr("by {time} at the latest", "time" to DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(it.toLong()))) }
    return s
}
